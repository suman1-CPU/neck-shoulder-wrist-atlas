// Which findings open when a part is clicked: one table, for every part of every pack.
// A part stands beside a finding only if the wording of that finding names it, or the place it belongs to. All other parts open none, among them the small joints beside the
// discs, the fat and the veins round the nerves, the small muscles of the hand, the skin branches of the ulnar nerve that need a test of their own, and the arteries of the fingers.
// The names on the model are no help here: many of them only show the way. `node dev/ui/mentions.mjs` prints every part with what it opens.
import { ITEMS } from '../findings/ledger.js';

const list = text => text.trim().split(/\s+/), right = text => list(text).map(name => `${name}_r`), sides = text => list(text).flatMap(name => [`${name}_r`, `${name}_l`]);
const each = (names, levels) => list(levels).flatMap(level => list(names).map(name => name.replace('*', level))).join(' ');
const NERVE = 'root_ventral_* root_dorsal_* drg_* nerve_* nerve_*_outer';   // one nerve of the neck, from the cord to the arm

const TABLE = {
  // MRI of the neck
  disc_c6_c7: [...list('disc_c6_c7 nucleus_c6_c7'), ...sides(`annulus_lateral_c6_c7 ${each(NERVE, 'c7')}`)],
  discs_mild: [...list(each('disc_* nucleus_*', 'c4_c5 c5_c6 c7_t1')), ...sides(`annulus_lateral_c4_c5 annulus_lateral_c5_c6 ${each(NERVE, 'c5 c6 c8')}`)],
  // no levels are given for these two, so they stand at every disc of the neck and at every bone beside one
  discs_dry: list(each('disc_* nucleus_*', 'c2_c3 c3_c4 c4_c5 c5_c6 c6_c7 c7_t1')),
  osteophytes: list('osteophytes c2 c3 c4 c5 c6 c7 t1'),
  canal: [],
  cord: list('spinal_cord cord_grey_matter'),
  spine_normal: [...list('c1 c2 c3 c4 c5 c6 c7'), ...sides(each('facet_cartilage_* facet_capsule_*', 'c2_c3 c3_c4 c4_c5 c5_c6 c6_c7 c7_t1'))],
  discs_upper: [...list(each('disc_* nucleus_*', 'c2_c3 c3_c4')), ...sides('annulus_lateral_c2_c3 annulus_lateral_c3_c4')],
  // MRI of the right shoulder and arm
  capsulitis: right('coracohumeral_ligament inferior_glenohumeral_ligament glenohumeral_capsule rotator_interval_capsule'),
  tendinosis: right('supraspinatus infraspinatus'),
  ac_joint: right('ac_capsule ac_ligament ac_disc cartilage_ac scapula clavicle'),
  shoulder_normal: right('subscapularis teres_minor biceps_long_head labrum cartilage_humeral_head cartilage_glenoid fat_subacromial'),
  tear: [],   // the finding of the two tendons says so itself
  arm_normal: right('humerus biceps_long_head biceps_short_head brachialis coracobrachialis triceps_long_head triceps_lateral_head triceps_medial_head brachial_veins'),
  // Nerve test, and the shape drawn for it
  carpal_tunnel: right('median_root_lateral median_root_medial median_nerve median_nerve_wrist median_nerve_fat median_bundles median_recurrent_branch median_common_digital median_digital'),
  wrist_shape: right('flexor_retinaculum median_nerve_wrist median_nerve_fat median_bundles'),
  nerves_normal: right('ulnar_nerve ulnar_nerve_wrist ulnar_nerve_fat ulnar_bundles ulnar_nerve_superficial ulnar_nerve_deep ulnar_common_digital ulnar_digital'),
  needle_test: [],
  // CT angiogram
  arteries_normal: [...list('aortic_arch brachiocephalic_trunk subclavian_artery_r subclavian_artery_l'), ...right('axillary_artery brachial_artery radial_artery ulnar_artery common_interosseous_artery anterior_interosseous_artery interosseous_arteries')],
  outlet_normal: ['c7', ...sides('scalene_anterior scalene_middle rib_1 clavicle pectoralis_minor')],   // the walls of the three spaces, and the bone an extra rib would grow from
  palmar_arches: right('superficial_palmar_arch deep_palmar_arch'),
  // the muscles and bones of the arm down to the wrist. Not those of the hand: nobody looked at its small muscles one by one
  ct_soft_normal: right(`humerus radius ulna deltoid_clavicular deltoid_acromial deltoid_spinal biceps_long_head biceps_short_head coracobrachialis brachialis triceps_long_head triceps_lateral_head
    triceps_medial_head anconeus pronator_teres pronator_teres_ulnar_head flexor_carpi_radialis palmaris_longus flexor_carpi_ulnaris flexor_carpi_ulnaris_ulnar_head flexor_digitorum_superficialis
    flexor_digitorum_superficialis_radial_head flexor_digitorum_profundus flexor_pollicis_longus pronator_quadratus brachioradialis extensor_carpi_radialis_longus extensor_carpi_radialis_brevis
    extensor_digitorum extensor_digiti_minimi extensor_carpi_ulnaris extensor_carpi_ulnaris_ulnar_head supinator abductor_pollicis_longus extensor_pollicis_brevis extensor_pollicis_longus extensor_indicis`),
  // Symptoms
  symptoms: right('skin_shoulder skin_arm skin_forearm skin_hand'),
  tingling_question: []
};

/** The findings about each part, in the order of the ledger, where what was found comes before what was normal. */
export const MENTIONS = new Map();
for (const { id } of ITEMS) for (const part of TABLE[id] ?? []) MENTIONS.set(part, [...MENTIONS.get(part) ?? [], id]);
export const mentionsOf = part => MENTIONS.get(part) ?? [];
