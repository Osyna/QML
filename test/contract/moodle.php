<?php
define('CLI_SCRIPT', true);
require '/opt/bitnami/moodle/config.php';
require_once($CFG->dirroot . '/user/lib.php');
require_once($CFG->dirroot . '/course/lib.php');
require_once($CFG->dirroot . '/course/modlib.php');
require_once($CFG->dirroot . '/mod/lti/locallib.php');
\core\session\manager::set_user(get_admin());
$base = getenv('QML_URL');
$blocked = preg_split('/\R/', get_config('core', 'curlsecurityblockedhosts') ?: '');
$blocked = array_filter($blocked, fn($entry) => trim($entry) !== '172.16.0.0/12');
set_config('curlsecurityblockedhosts', implode("\n", $blocked));
$ports = get_config('core', 'curlsecurityallowedport') ?: '';
set_config('curlsecurityallowedport', $ports . "\n" . parse_url($base, PHP_URL_PORT));
$user = (object) ['username' => 'contractstudent', 'password' => 'ContractPass123!', 'firstname' => 'Contract', 'lastname' => 'Student', 'email' => 'student@example.test', 'auth' => 'manual', 'confirmed' => 1, 'mnethostid' => $CFG->mnet_localhost_id];
$userid = user_create_user($user);
if (!validate_internal_user_password($DB->get_record('user', ['id' => $userid]), 'ContractPass123!')) {
    throw new Exception('Created Moodle student password does not validate');
}
$course = create_course((object) ['fullname' => 'Contract course', 'shortname' => 'contractcourse', 'category' => 1]);
$manual = enrol_get_plugin('manual');
$instances = enrol_get_instances($course->id, true);
$instance = null;
foreach ($instances as $item) if ($item->enrol === 'manual') $instance = $item;
if (!$instance) $instance = $DB->get_record('enrol', ['id' => $manual->add_instance($course)]);
$role = $DB->get_record('role', ['shortname' => 'student'], '*', MUST_EXIST);
$manual->enrol_user($instance, $userid, $role->id);
$type = (object) ['state' => LTI_TOOL_STATE_CONFIGURED];
$config = (object) [
    'lti_typename' => 'QML contract',
    'lti_toolurl' => $base . '/lti/launch',
    'lti_ltiversion' => LTI_VERSION_1P3,
    'lti_initiatelogin' => $base . '/lti/login',
    'lti_redirectionuris' => $base . '/lti/launch',
    'lti_keytype' => LTI_JWK_KEYSET,
    'lti_publickeyset' => $base . '/.well-known/jwks.json',
    'lti_acceptgrades' => LTI_SETTING_ALWAYS,
    'ltiservice_gradesynchronization' => 2,
];
$typeid = lti_add_type($type, $config);
$type = $DB->get_record('lti_types', ['id' => $typeid], '*', MUST_EXIST);
$module = $DB->get_record('modules', ['name' => 'lti'], '*', MUST_EXIST);
$activity = (object) ['modulename' => 'lti', 'module' => $module->id, 'name' => 'QML quiz', 'intro' => '', 'introformat' => FORMAT_HTML, 'typeid' => $typeid, 'toolurl' => $base . '/lti/launch', 'section' => 0, 'visible' => 1, 'grade' => 100, 'instructorchoiceacceptgrades' => LTI_SETTING_ALWAYS];
$activity = add_moduleinfo($activity, $course);
echo json_encode(['typeid' => $typeid, 'clientid' => $type->clientid, 'courseid' => $course->id, 'cmid' => $activity->coursemodule, 'userid' => $userid, 'platform' => get_tool_type_config($type)]);
