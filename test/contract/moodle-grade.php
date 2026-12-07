<?php
define('CLI_SCRIPT', true);
require '/opt/bitnami/moodle/config.php';
$userid = (int) getenv('MOODLE_USERID');
$courseid = (int) getenv('MOODLE_COURSEID');
$sql = "SELECT g.finalgrade FROM {grade_grades} g JOIN {grade_items} i ON i.id = g.itemid WHERE g.userid = :userid AND i.courseid = :courseid AND i.itemmodule = 'lti'";
$grade = $DB->get_field_sql($sql, ['userid' => $userid, 'courseid' => $courseid]);
echo json_encode(['grade' => $grade === false ? null : $grade]);
