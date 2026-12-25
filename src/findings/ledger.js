// What the page may show and say. Every part of the page takes its facts from here.
//
// status
//   'finding'       stated as abnormal in a report
//   'normal'        stated as normal in a report. Where a report says less or more than that, the item has a `label` of its own
//   'measurement'   a number given in a report
//   'unstated'      not given in the reports, so never shown as fact
//   'illustration'  drawn to explain a finding; the page must label it as an illustration
//   'symptom'       from the history on the nerve report
//   'question'      comes from reading the reports together; for the doctor to judge
//
// note  = words that stay on screen while the item is shown.
// label = words in place of the status label.
// plain and clinical say the same facts. The two ends of the slider are called "Without findings" and "With findings", so "normal" stands only where a report says normal.
// Never add a name, age, date, place, reference number or clinician to this file.

export const STATUS_LABEL = {
  finding: 'In the report',
  normal: 'Reported normal',
  measurement: 'Measured in the report',
  unstated: 'Not stated in the report',
  illustration: 'Illustration',
  symptom: 'Symptom, from the nerve test report',
  question: 'For the doctor to judge'
};

export const TESTS = {
  neck_mri: 'MRI of the neck',
  shoulder_mri: 'MRI of the right shoulder and arm',
  ct_angio: 'CT scan of the arteries of both arms (CT angiogram)',
  nerve_test: 'Nerve test (nerve conduction study)',
  history: 'Symptoms',
  together: 'Nerve test report and textbook maps',
  none: 'Not from a report'
};

// These three lines must appear on the page.
export const BASIS = [
  'This is a standard anatomy model in typical female proportions, reshaped to match four written reports: an MRI of the neck, an MRI of the right shoulder and arm, a CT scan of the arteries of both arms, and a nerve test. It was not made from the scan images.',
  'The only sizes given in the reports are the spinal canal diameters. The size of every other change shown here is an illustration.',
  'No scan report describes the carpal tunnel (the narrow passage at the wrist) or the nerve inside it. Carpal tunnel syndrome is suggested by the nerve test, which covers both wrists. The model shows the right wrist.'
];

// The bodies the page offers. The page opens on the first. With one entry there is no switch.
export const BODIES = [
  { id: 'female', label: 'Female' },
];
export const BODY_NOTE = 'The reported neck measurements are built into this model. Its other sizes are typical female sizes, from published studies where there are any.';
// Stands after BODY_NOTE wherever there is a slider.
export const NORMAL_NOTE = 'In the neck, "Without findings" takes away the bulges, the drying of the discs and the bony outgrowths. The bone round the spinal canal stays as built from the reported widths, so this end of the slider says nothing about whether those widths are normal.';

// Spinal canal diameter at disc level, in mm. C7-T1 was not given.
export const CANAL_MM = { 'C2-C3': 10, 'C3-C4': 10, 'C4-C5': 10, 'C5-C6': 9, 'C6-C7': 9 };

// `line` is the plain line, `clinical` the same in clinical wording. `names` stands on the page of that place, in plain wording only.
export const SITES = [
  {
    id: 'neck', title: 'Neck',
    line: 'A disc low in the neck (C6-C7) touches both C7 nerves',
    clinical: 'C6-C7 disc bulge abutting both exiting C7 nerve roots',
    names: 'Neck bones are counted from the top, C1 to C7. T1 is the first bone of the upper back. A disc is named after the two bones it lies between. The C7 nerve leaves the neck between C6 and C7, the C8 nerve between C7 and T1.'
  },
  {
    id: 'shoulder', title: 'Right shoulder',
    line: 'Frozen shoulder, two thickened tendons, worn joint on top',
    clinical: 'Adhesive capsulitis, supraspinatus and infraspinatus tendinosis, degenerative changes in the acromioclavicular joint'
  },
  {
    id: 'wrist', title: 'Wrist',
    line: 'Nerve test suggests carpal tunnel syndrome in both wrists',
    clinical: 'Nerve conduction study suggestive of moderate bilateral carpal tunnel syndrome'
  },
  {
    id: 'arteries', title: 'Arteries',
    line: 'Normal width in both arms, faint dye in the palms',
    clinical: 'No evidence of focal or diffuse stenosis in the upper limb arteries, faint contrast opacification of the palmar arches'
  },
  {
    id: 'hand', title: 'Symptoms',
    line: 'Pain in the right arm, tingling and numbness on the little-finger side',
    clinical: 'Pain in the right upper limb, tingling and numbness on the ulnar side'
  }
];

export const ITEMS = [
  // ------------------------------------------------------------------ Neck
  {
    id: 'disc_c6_c7', site: 'neck', test: 'neck_mri', side: 'both', status: 'finding',
    clinical: 'C6-C7: diffuse posterior disc bulge indenting the anterior subarachnoid space, encroaching on both neural foramina and abutting both exiting C7 nerve roots.',
    plain: 'The disc between C6 and C7 bulges backwards into the fluid space in front of the spinal cord. It pushes into the nerve openings on both sides and touches both C7 nerves. The report does not say whether the nerves are squeezed.',
    note: 'Shape based on the report. The size is an illustration.'
  },
  {
    id: 'discs_mild', site: 'neck', test: 'neck_mri', side: 'both', status: 'finding',
    clinical: 'C4-C5, C5-C6 and C7-T1 (C7-D1 in the report): mild diffuse posterior bulges indenting the anterior subarachnoid space, with no obvious foraminal narrowing or nerve root compression.',
    plain: 'The discs at C4-C5, C5-C6 and C7-T1 (C7-D1 in the report) bulge slightly into the fluid space in front of the spinal cord. There is no obvious narrowing of the nerve openings and no obvious pressure on nerves.',
    note: 'Shape based on the report. The size is an illustration.'
  },
  {
    id: 'discs_dry', site: 'neck', test: 'neck_mri', side: 'both', status: 'finding',
    clinical: 'Desiccation of a few cervical intervertebral discs. The levels are not stated.',
    plain: 'A few neck discs have dried out. The report does not say which ones.',
    note: 'The report does not say which discs. The ones shown are an illustration.'
  },
  {
    id: 'osteophytes', site: 'neck', test: 'neck_mri', side: 'both', status: 'finding',
    clinical: 'Paradiscal osteophytes. The levels are not stated.',
    plain: 'Bony outgrowths (osteophytes) have formed beside some discs. The report does not say which levels, or how large they are.',
    note: 'The report does not say which levels. The ones shown are an illustration.'
  },
  {
    id: 'canal', site: 'neck', test: 'neck_mri', side: 'midline', status: 'measurement',
    clinical: 'Spinal canal diameter at disc level: C2-C3 10 mm, C3-C4 10 mm, C4-C5 10 mm, C5-C6 9 mm, C6-C7 9 mm. No figure is given for C7-T1. The report gives the figures without comment.',
    plain: 'The spinal canal, the channel that holds the spinal cord, measures 9 to 10 mm at the discs from C2-C3 to C6-C7. The report gives no figure for C7-T1, and does not say whether these widths are narrow or normal. It describes the spinal cord as normal.',
    note: 'Widths from the report. The size of the bulges is an illustration. The report does not say between which points it measured. In this model the lines run from the ligament behind the disc to the ligament at the back of the canal.'
  },
  {
    id: 'cord', site: 'neck', test: 'neck_mri', side: 'midline', status: 'normal',
    clinical: 'Cord normal in signal and morphology.',
    plain: 'The spinal cord looks normal.'
  },
  {
    id: 'spine_normal', site: 'neck', test: 'neck_mri', side: 'both', status: 'normal',
    clinical: 'Normal alignment and curvature. Vertebral height, contour and marrow signal normal apart from the osteophytes. Posterior elements and craniovertebral junction normal. No abnormal pre- or paraspinal soft tissue.',
    plain: 'The neck bones are normal in line, curve, height and shape, apart from the bony outgrowths beside some discs. Their marrow, the arches and joints at the back and the junction with the skull are normal too, and there is no abnormal soft tissue in front of or beside the spine.'
  },
  {
    id: 'discs_upper', site: 'neck', test: 'neck_mri', side: 'both', status: 'unstated',
    clinical: 'No bulge is described at C2-C3 or C3-C4.',
    plain: 'The report does not describe a bulge at the top two discs.'
  },

  // -------------------------------------------------------------- Shoulder
  {
    id: 'capsulitis', site: 'shoulder', test: 'shoulder_mri', side: 'right', status: 'finding',
    clinical: 'Abnormal signal in the rotator interval with thickening of the coracohumeral and inferior glenohumeral ligaments, reported as adhesive capsulitis.',
    plain: 'Two ligaments of the joint capsule are thickened, and the gap between the top and front tendons looks abnormal. The report calls this adhesive capsulitis. The everyday name is frozen shoulder.',
    note: 'Shape based on the report. The thickness and colour are an illustration.'
  },
  {
    id: 'tendinosis', site: 'shoulder', test: 'shoulder_mri', side: 'right', status: 'finding',
    clinical: 'Diffuse thickening with intermediate signal on T1 and fat-suppressed proton density in the supraspinatus and infraspinatus tendons, reported as tendinosis.',
    plain: 'Two of the tendons that move the shoulder, the supraspinatus and infraspinatus, are thickened throughout, and their signal on the scan is changed. The report calls this tendinosis, which means wear inside the tendon. It does not describe a tear.',
    note: 'Shape based on the report. The thickness and colour are an illustration.'
  },
  {
    id: 'ac_joint', site: 'shoulder', test: 'shoulder_mri', side: 'right', status: 'finding',
    clinical: 'Degenerative changes in the acromioclavicular joint with a down-sloping acromion.',
    plain: 'The small joint on top of the shoulder is worn, and the acromion, the bone above the tendons, slopes downwards.',
    note: 'The report says that the acromion slopes down, but not towards which side or by how much. The tilt and the worn joint edges shown are an illustration.'
  },
  {
    id: 'shoulder_normal', site: 'shoulder', test: 'shoulder_mri', side: 'right', status: 'normal',
    clinical: 'Rest of the rotator cuff, biceps tendon and glenoid labrum normal. Glenohumeral joint space preserved, no evidence of effusion, articular margins intact, no marrow abnormality. Subacromial and subdeltoid fat planes preserved.',
    plain: 'The other rotator cuff tendons, the biceps tendon and the socket rim are normal. The main joint keeps its normal space, its edges are intact, and no extra fluid was seen in it. The bone marrow is normal, and the fat layers under the acromion and the deltoid muscle are preserved.'
  },
  {
    id: 'tear', site: 'shoulder', test: 'shoulder_mri', side: 'right', status: 'unstated',
    clinical: 'No tendon tear is described.',
    plain: 'The report does not describe a tear.'
  },
  {
    id: 'arm_normal', site: 'shoulder', test: 'shoulder_mri', side: 'right', status: 'normal',
    clinical: 'Screening of the right arm: visualised humerus and muscles normal, neurovascular bundles unremarkable.',
    plain: 'The scan also took a brief look at the upper arm. The bone, the muscles and the bundles of nerves and vessels there look normal. A scan shows how nerves look, not how well they carry signals.'
  },

  // ----------------------------------------------------------------- Wrist
  {
    id: 'carpal_tunnel', site: 'wrist', test: 'nerve_test', side: 'both', status: 'finding',
    clinical: 'Prolonged median motor onset latencies and sensory peak latencies on both sides, with reduced sensory conduction velocity and preserved amplitudes. Reported as an abnormal study, suggestive of moderate bilateral carpal tunnel syndrome. The report recommends clinical correlation.',
    plain: 'On both sides, signals in the median nerve arrive late, and those for feeling also travel more slowly. Their strength is preserved. This nerve runs through the carpal tunnel, a narrow passage at the wrist. The report calls the test abnormal and says that it suggests moderate carpal tunnel syndrome in both wrists, to be read together with the symptoms and an examination. "Moderate" describes the test result, not how bad the symptoms are.',
    note: 'Suggested by a nerve test. No scan report describes this nerve at the wrist.'
  },
  {
    id: 'wrist_shape', site: 'wrist', test: 'none', side: 'right', status: 'illustration',
    clinical: 'No imaging report describes the carpal tunnel or the median nerve at the wrist. The CT angiogram covered the wrists, but its report is about arteries, muscles, bones and soft tissue in general, and does not name this nerve. The shape of the nerve and of the flexor retinaculum is an illustration of carpal tunnel syndrome.',
    plain: 'No scan report describes the median nerve at the wrist. The CT scan covered the wrists, but its report does not name this nerve. So the squeezed shape of the nerve here, and the shape of the band over it, are an illustration of carpal tunnel syndrome.',
    note: 'Illustration. No scan report describes this nerve at the wrist.'
  },
  {
    id: 'nerves_normal', site: 'wrist', test: 'nerve_test', side: 'both', status: 'normal',
    clinical: 'All other sampled nerves, including the ulnar nerves, within normal limits. Motor amplitudes and conduction velocities normal in all nerves sampled. F-wave latencies normal. The lower limbs were also tested. The nerves tested there are not named. The segments tested are not stated for any nerve.',
    plain: 'The test covered the arms and the legs. Apart from the median nerves, every nerve tested was normal, including the ulnar nerves of both arms. The strength and speed of the signals to the muscles, and a late signal called the F wave, were normal in every nerve tested, the median nerves included. The report does not name the nerves tested in the legs, or say which stretches of any nerve were tested.'
  },
  {
    id: 'needle_test', site: 'wrist', test: 'nerve_test', side: 'both', status: 'unstated',
    clinical: 'No needle EMG is described.',
    plain: 'The report does not mention a needle test of the muscles.'
  },

  // -------------------------------------------------------------- Arteries
  {
    id: 'arteries_normal', site: 'arteries', test: 'ct_angio', side: 'both', status: 'normal',
    clinical: 'Aortic arch and great vessel origins appear normal. Right brachiocephalic trunk and both subclavian, axillary, brachial, radial, ulnar and interosseous arteries normal in course and calibre. No evidence of focal or diffuse stenosis in the upper limb arteries, or of abnormal collateral vessels. Scanned with the arms abducted.',
    plain: 'The arch of the main artery from the heart and the start of its large branches look normal. The arteries of both arms, down to the forearm, are normal in course and width. No narrowing and no abnormal detour vessels were seen. During the scan the arms were held away from the body.',
    note: 'Both arms were scanned, raised to the side. Here only the right arm is modelled in full, hanging down.'
  },
  {
    id: 'outlet_normal', site: 'arteries', test: 'ct_angio', side: 'both', status: 'normal',
    label: 'No abnormal soft tissue seen',
    clinical: 'No evidence of abnormal soft tissue density in the scalene triangle, costoclavicular space or retropectoralis space. No evidence of a bony cervical rib or an enlarged C7 transverse process. The scan was made for the arteries and does not rule out nerve compression in these spaces.',
    plain: 'No extra bony rib and no enlarged side process of the C7 bone were seen, and no abnormal tissue in the spaces the nerves and vessels pass through on their way to the arm. This scan was done to look at the arteries, so it cannot rule out pressure on a nerve there.',
    note: 'Scanned with the arms raised to the side. The arm shown here hangs down.'
  },
  {
    id: 'palmar_arches', site: 'arteries', test: 'ct_angio', side: 'both', status: 'normal',
    label: 'Normal width, faint dye',
    clinical: 'Superficial and deep palmar arches appear normal in calibre, but show faint contrast opacification.',
    plain: 'The arteries of the palm look normal in size, but the dye showed up only faintly there. The report does not say why, and it found no narrowing in the arteries of either arm.'
  },
  {
    id: 'ct_soft_normal', site: 'arteries', test: 'ct_angio', side: 'both', status: 'normal',
    clinical: 'Visualised soft tissue and muscles symmetrical, with normal bulk. Visualised bones of normal density.',
    plain: 'The muscles and other soft tissue seen on this scan look the same on both sides and are a normal size. The bones seen have normal density.'
  },

  // ---------------------------------------------------- Symptoms and hand
  {
    id: 'symptoms', site: 'hand', test: 'history', side: 'right', status: 'symptom',
    clinical: 'Pain in the right upper limb radiating from the shoulder, with tingling and numbness on the ulnar side.',
    plain: 'Right arm pain spreading from the shoulder, with tingling and numbness on the little-finger side.',
    note: 'The report says only "the ulnar side", which is the little-finger side. The area shown is an illustration.'
  },
  {
    id: 'tingling_question', site: 'hand', test: 'together', side: 'right', status: 'question',
    clinical: 'Tingling and numbness are reported on the ulnar side, pain over the right upper limb radiating from the shoulder. On textbook maps the ulnar border of the hand belongs to the ulnar nerve and the C8 root, while the median nerve and the C7 root mainly serve other fingers. These maps overlap and vary between people, so the site of a symptom alone does not identify its source. This page shows what the reports describe and gives no opinion on the cause.',
    plain: 'The tingling and numbness are reported on the ulnar side, the side of the little finger. The pain is reported in the right arm, spreading from the shoulder. In textbooks, the ulnar nerve and the C8 nerve from the neck serve the little finger and that edge of the hand, while the median nerve and the C7 nerve mostly serve other fingers. But these areas overlap and differ from person to person, so the place of a symptom alone does not show its cause. This page shows what the reports describe. It does not say which finding causes the symptoms. That is for the doctor to judge.',
    note: 'Typical areas. They overlap and vary from person to person.'
  }
];

export const itemsFor = site => ITEMS.filter(item => item.site === site);
export const item = id => ITEMS.find(entry => entry.id === id);
