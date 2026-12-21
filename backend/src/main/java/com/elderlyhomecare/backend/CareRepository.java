package com.elderlyhomecare.backend;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

@Repository
class CareRepository {
    private final JdbcTemplate sql;
    CareRepository(JdbcTemplate sql) { this.sql=sql; }
    void initialize(String defaults) {
        if(sql.queryForObject("SELECT COUNT(*) FROM care_runtime",Integer.class)==0)
            sql.update("INSERT INTO care_runtime VALUES(1,?,?)",defaults,"{}");
    }
    <T> T runtime(boolean lock,RowMapper<T> mapper) {
        return sql.queryForObject("SELECT settings_json,state_json FROM care_runtime WHERE id=1"+(lock?" FOR UPDATE":""),mapper);
    }
    void saveState(String json) { sql.update("UPDATE care_runtime SET state_json=? WHERE id=1",json); }
    void saveSettings(String json) { sql.update("UPDATE care_runtime SET settings_json=? WHERE id=1",json); }

    void insertScene(Object name, Object json) {
        sql.update("INSERT INTO scenes(name,scene_json) VALUES(?,?)", name, json);
    }
    void updateScene(Object name, Object json, Object id) {
        sql.update("UPDATE scenes SET name=?,scene_json=? WHERE id=?", name, json, id);
    }
    void deleteScene(Object id) {
        sql.update("DELETE FROM scenes WHERE id=?", id);
    }
    void insertExecution(Object executionId, Object sceneId, Object json) {
        sql.update("INSERT INTO scene_executions(execution_id,scene_id,running,result_json) VALUES(?,?,true,?)", executionId, sceneId, json);
    }
    void updateExecution(Object running, Object json, Object executionId) {
        sql.update("UPDATE scene_executions SET running=?,result_json=? WHERE execution_id=?", running, json, executionId);
    }
    <T> List<T> scenes(RowMapper<T> mapper,Object... args) {
        return sql.query("SELECT id,scene_json FROM scenes ORDER BY id",mapper,args);
    }
    enum ExecutionQuery {
        RUNNING("running=true"), RECENT("scene_id=? ORDER BY id DESC LIMIT 10"),
        BY_ID("execution_id=?"), ACTIVE_SCENE("scene_id=? AND running=true");
        final String clause;
        ExecutionQuery(String clause) {this.clause=clause;}
    }
    <T> List<T> executions(ExecutionQuery filter,RowMapper<T> mapper,Object... args) {
        return sql.query("SELECT result_json FROM scene_executions WHERE "+filter.clause,mapper,args);
    }
    void resolveAlert(Object json, Object key) {
        sql.update("UPDATE alerts SET event_key=NULL,alert_json=? WHERE event_key=?", json, key);
    }
    void insertAlert(Object key, Object json) {
        sql.update("INSERT INTO alerts(event_key,alert_json) VALUES(?,?)", key, json);
    }
    void updateActiveAlert(Object json, Object key) {
        sql.update("UPDATE alerts SET alert_json=? WHERE event_key=?", json, key);
    }
    void grant(Object actor, Object member, Object allowed) {
        sql.update("INSERT INTO member_grants(actor,username,allowed) VALUES(?,?,?)", actor, member, allowed);
    }
    void updateAlert(Object json, Object id) {
        sql.update("UPDATE alerts SET alert_json=? WHERE id=?", json, id);
    }
    int elderCount() {
        return sql.queryForObject("SELECT COUNT(*) FROM users WHERE role='ELDER' AND family_id IS NOT NULL",Integer.class);
    }
    List<String> memberNames(String member,String actor) {
        return sql.queryForList("SELECT username FROM users WHERE username=? AND role='CHILD' AND family_id=(SELECT family_id FROM users WHERE username=?) FOR UPDATE",String.class,member,actor);
    }
    <T> List<T> activeAlert(RowMapper<T> mapper,Object... args) {
        return sql.query("SELECT alert_json FROM alerts WHERE event_key=?",mapper,args);
    }
    <T> List<T> permissions(RowMapper<T> mapper,Object... args) {
        return sql.query("SELECT allowed FROM member_grants WHERE username=? ORDER BY id DESC LIMIT 1",mapper,args);
    }
    <T> List<T> legacyPrivacy(RowMapper<T> mapper,Object... args) {
        return sql.query("SELECT granted,changed_at FROM privacy_audit ORDER BY id DESC LIMIT 1",mapper,args);
    }
    <T> List<T> alerts(RowMapper<T> mapper,Object... args) {
        return sql.query("SELECT id,alert_json FROM alerts ORDER BY id DESC",mapper,args);
    }
    <T> List<T> lockAlert(RowMapper<T> mapper,Object... args) {
        return sql.query("SELECT alert_json FROM alerts WHERE id=? FOR UPDATE",mapper,args);
    }
    void unlinkDevice(Object deviceId) {
        sql.update("DELETE FROM furniture WHERE device_id=?", deviceId);
    }
    void renameDevice(Object name, Object deviceId) {
        sql.update("UPDATE furniture SET name=? WHERE device_id=?", name, deviceId);
    }
    void deleteSamples(Object deviceId) {
        sql.update("DELETE FROM samples WHERE sensor_id=?", deviceId);
    }
    void deleteHistory(Object deviceId) {
        sql.update("DELETE FROM device_state_history WHERE device_id=?", deviceId);
    }
    void deleteOrder(Object deviceId) {
        sql.update("DELETE FROM command_order WHERE request_id IN (SELECT request_id FROM commands WHERE device_id=?)", deviceId);
    }
    void deleteAttempts(Object deviceId) {
        sql.update("DELETE FROM command_attempts WHERE request_id IN (SELECT request_id FROM commands WHERE device_id=?)", deviceId);
    }
    void deleteCommands(Object deviceId) {
        sql.update("DELETE FROM commands WHERE device_id=?", deviceId);
    }
    void recordManual(Object requestId, Object deviceId, Object time) {
        sql.update("INSERT INTO habit_inputs(request_id,device_id,operated_at) VALUES(?,?,?)", requestId, deviceId, time);
    }
    void clearDemo() {
        sql.update("DELETE FROM habit_inputs WHERE demo_value IS NOT NULL");
    }
    void insertDemo(Object requestId, Object deviceId, Object time, Object value) {
        sql.update("INSERT INTO habit_inputs(request_id,device_id,operated_at,demo_value) VALUES(?,?,?,?)", requestId, deviceId, time, value);
    }
    <T> List<T> readings(boolean demo,long id,String capability,long start,long end,RowMapper<T> mapper) {
        String query=demo
            ? "SELECT operated_at,demo_value FROM habit_inputs WHERE demo_value IS NOT NULL AND device_id=?"
            : "SELECT i.operated_at,h.actual_value FROM habit_inputs i JOIN device_state_history h ON h.request_id=i.request_id AND h.device_id=i.device_id WHERE i.demo_value IS NULL AND i.device_id=? AND h.capability=?";
        return sql.query(query+" AND operated_at BETWEEN ? AND ? ORDER BY operated_at",mapper,
            demo?new Object[]{id,start,end}:new Object[]{id,capability,start,end});
    }
}
