export const CHAPTERS = [
  {
    title: 'CHAPTER 01 · FIELD RECOVERY',
    type: 'recovery',
    intro: 'In the fictional New Brunswick-inspired North Valley, four Northline raiders took three emergency supply cases. Clear their camp, recover the cases, and bring them back to the ranger cabin.',
    outro: 'The aid route is open again. A trail ledger points to an old lookout above Pineglass Trail.',
    failure: 'The field team is out of action. Restart this chapter or choose any chapter already unlocked.',
    spawn: { x: -7, z: 66 },
    sideGoal: 'Find the field notes at camp.',
    targets: [
      { id: 'field-notes', label: 'Field notes', x: 15, z: -63, optional: true }
    ]
  },
  {
    title: 'CHAPTER 02 · COLD TRAIL',
    type: 'investigation',
    intro: 'At the Northline camp, inspect three traces to learn where the stolen radio went. A charcoal route sketch is optional evidence.',
    outro: 'The clues agree: the radio is at Morrow Lookout. The Northline guards still patrol the ridge.',
    failure: 'The trail has gone cold for now. Try the investigation again or replay an earlier chapter.',
    spawn: { x: -4, z: -44 },
    sideGoal: 'Find the charcoal route sketch.',
    targets: [
      { id: 'trail-marks', label: 'Trail marks', x: -8, z: -51 },
      { id: 'radio-fragment', label: 'Radio fragment', x: 2, z: -62 },
      { id: 'supply-ledger', label: 'Supply ledger', x: 9, z: -48 },
      { id: 'charcoal-map', label: 'Charcoal route sketch', x: -15, z: -58, optional: true }
    ]
  },
  {
    title: 'CHAPTER 03 · NO LANTERNS',
    type: 'stealth',
    intro: 'Slip past three Northline lookouts and activate the Morrow Lookout relay. Stay low with C or the crouch control; the spare battery is an optional side goal.',
    outro: 'The relay is back online. A courier is running the stolen radio toward West Ford.',
    failure: 'The lookouts raised the alarm before the relay was reached. Change your route, stay low, and try again.',
    spawn: { x: 0, z: -38 },
    sideGoal: 'Collect the spare relay battery.',
    targets: [
      { id: 'morrow-relay', label: 'Morrow Lookout relay', x: 0, z: -55 },
      { id: 'spare-battery', label: 'Spare relay battery', x: -14, z: -58, optional: true }
    ]
  },
  {
    title: 'CHAPTER 04 · RUNNER’S ROUTE',
    type: 'pursuit',
    intro: 'A Northline courier is fleeing down Pineglass Trail with the stolen radio. Catch up and safely apprehend them before they reach West Ford.',
    outro: 'The courier is safe and the radio is recovered. An SOS is coming from the Hollow Creek footpath.',
    failure: 'The courier reached West Ford. Restart the pursuit and close the distance sooner.',
    spawn: { x: 0, z: -36 },
    runner: { x: 0, z: -58, speed: 3.25, escapeZ: -96, timeLimit: 28 },
    sideGoal: 'Recover the dropped route sketch.',
    targets: [
      { id: 'route-sketch', label: 'Dropped route sketch', x: 8, z: -50, optional: true }
    ]
  },
  {
    title: 'CHAPTER 05 · HOLLOW CREEK',
    type: 'rescue',
    intro: 'Two volunteer hikers are cut off near Hollow Creek. Reach their SOS repeater, then return to the ranger cabin so the county rescue crew can find them.',
    outro: 'Both hikers are accounted for and the rescue crew has their location. The North Valley aid route is safe again.',
    failure: 'The rescue signal faded before the team could reach it. Try again or replay any unlocked chapter.',
    spawn: { x: 0, z: -32 },
    sideGoal: 'Collect the first-aid pouch.',
    targets: [
      { id: 'hollow-creek-sos', label: 'Hollow Creek SOS repeater', x: 0, z: -22 },
      { id: 'first-aid-pouch', label: 'First-aid pouch', x: 10, z: -26, optional: true }
    ]
  },
  {
    title: 'CHAPTER 06 · THE LAST BEACON',
    type: 'finale',
    bossName: 'Calder Wren',
    intro: 'After five North Valley crew missions, the trail leads to fictional Northline Syndicate leader Calder Wren at the Pineglass relay camp. Keep West Ford families safe, make a timed evacuation decision, then stay low and detain Wren without harm.',
    outro: 'The West Ford families are safe. Calder Wren is detained without injury, and Northline’s false aid route is exposed.',
    failure: 'The approach was compromised before Calder Wren could be safely detained. The county shelter remains secure; regroup and try again.',
    spawn: { x: 0, z: -32 },
    sideGoal: 'Recover the Northline route ledger.',
    targets: [
      { id: 'west-ford-radio', label: 'West Ford shelter radio', x: 0, z: -38 },
      { id: 'pineglass-route-ledger', label: 'Northline route ledger', x: 6, z: -59, optional: true, prop: 'ledger' }
    ]
  }
];
