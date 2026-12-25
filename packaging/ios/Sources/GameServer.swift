import Foundation
import Network

/// Serves the bundled www folder over http://127.0.0.1 so the game loads with
/// the same origin rules as any website: ES modules, import maps and
/// localStorage all behave exactly as they do in a browser.
final class GameServer {
    private let root: URL
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "northbound.local-server")
    private let ports: [UInt16] = [47823, 47824, 47825, 47826, 47827, 47828]
    private var attempt = 0

    init(root: URL) {
        self.root = root
    }

    func start(onReady: @escaping (UInt16) -> Void) {
        startAttempt(onReady: onReady)
    }

    private func startAttempt(onReady: @escaping (UInt16) -> Void) {
        guard attempt < ports.count else { return }
        let port = NWEndpoint.Port(rawValue: ports[attempt]) ?? NWEndpoint.Port.any
        attempt += 1
        let parameters = NWParameters.tcp
        parameters.allowLocalEndpointReuse = true
        guard let listener = try? NWListener(using: parameters, on: port) else {
            startAttempt(onReady: onReady)
            return
        }
        self.listener = listener
        listener.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                if let bound = listener.port?.rawValue {
                    onReady(bound)
                }
            case .failed:
                listener.cancel()
                self?.startAttempt(onReady: onReady)
            default:
                break
            }
        }
        listener.newConnectionHandler = { [weak self] connection in
            self?.handle(connection)
        }
        listener.start(queue: queue)
    }

    private func handle(_ connection: NWConnection) {
        connection.start(queue: queue)
        receive(connection, buffer: Data())
    }

    private func receive(_ connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, isComplete, error in
            guard let self = self else { return }
            var request = buffer
            if let data = data { request.append(data) }
            if let headerRange = request.range(of: Data("\r\n\r\n".utf8)) {
                let head = String(decoding: request[..<headerRange.lowerBound], as: UTF8.self)
                let line = head.split(separator: "\r\n").first.map(String.init) ?? ""
                let parts = line.split(separator: " ")
                let path = parts.count > 1 ? String(parts[1]) : "/"
                self.respond(on: connection, path: path)
            } else if error == nil && !isComplete && request.count < 65536 {
                self.receive(connection, buffer: request)
            } else {
                connection.cancel()
            }
        }
    }

    private func respond(on connection: NWConnection, path rawPath: String) {
        let pathOnly = rawPath.components(separatedBy: "?").first ?? "/"
        let decoded = pathOnly.removingPercentEncoding ?? pathOnly
        let relative = decoded == "/" || decoded.isEmpty ? "index.html" : String(decoded.dropFirst())
        let fileURL = root.appendingPathComponent(relative).standardizedFileURL
        let rootPath = root.standardizedFileURL.path
        if fileURL.path.hasPrefix(rootPath), let data = try? Data(contentsOf: fileURL) {
            let mime = GameServer.mimeType(for: fileURL.pathExtension.lowercased())
            let header = "HTTP/1.1 200 OK\r\nContent-Type: \(mime)\r\nContent-Length: \(data.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
            var payload = Data(header.utf8)
            payload.append(data)
            connection.send(content: payload, completion: .contentProcessed { _ in connection.cancel() })
        } else {
            let header = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            connection.send(content: Data(header.utf8), completion: .contentProcessed { _ in connection.cancel() })
        }
    }

    private static func mimeType(for ext: String) -> String {
        switch ext {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "svg": return "image/svg+xml"
        case "ico": return "image/x-icon"
        default: return "application/octet-stream"
        }
    }
}
