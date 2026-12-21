package com.elderlyhomecare.backend;

import java.util.List;
import java.util.Map;
import org.apache.ibatis.annotations.*;

@Mapper
public interface Store {
    @Select("SELECT * FROM rooms ORDER BY id") List<Map<String,Object>> rooms();
    @Select("SELECT * FROM rooms ORDER BY id FOR UPDATE") List<Map<String,Object>> lockRooms();
    @Select("SELECT * FROM furniture ORDER BY id FOR UPDATE") List<Map<String,Object>> lockItems();
    @Select("SELECT code FROM furniture_types WHERE code=#{code} FOR UPDATE") String lockTemplate(String code);
    @Select("SELECT code FROM device_types WHERE code=#{code} FOR UPDATE") String lockDeviceType(String code);
    @Insert("INSERT INTO template_previews(code,sketch) VALUES(#{code},#{sketch})")
    void preview(@Param("code") String code,@Param("sketch") String sketch);
    @Select("SELECT (SELECT COUNT(*) FROM furniture WHERE type=#{code}) + (SELECT COUNT(*) FROM devices WHERE type=#{code}) + (SELECT COUNT(*) FROM furniture_types WHERE device_type=#{code} AND code<>#{code})")
    int referencesToType(String code);
    @Delete("DELETE FROM template_previews WHERE code=#{code}") void deletePreview(String code);
    @Delete("DELETE FROM furniture_types WHERE code=#{code}") void deleteTemplate(String code);
    @Delete("DELETE FROM device_types WHERE code=#{code}") void deleteDeviceType(String code);
    @Select("SELECT * FROM users WHERE username=#{username}") Map<String,Object> user(String username);
    @Select("SELECT id, family_id, username, display_name, role FROM users ORDER BY id") List<Map<String,Object>> users();
    @Insert("INSERT INTO families(name) VALUES(#{name})") @Options(useGeneratedKeys=true,keyProperty="id") void addFamily(Map<String,Object> row);
    @Select("SELECT id, name FROM families ORDER BY id LIMIT 1") Map<String,Object> firstFamily();
    @Insert("INSERT INTO family_rooms(family_id,room_id) VALUES(#{familyId},#{roomId})") void addFamilyRoom(@Param("familyId") long familyId,@Param("roomId") long roomId);
    @Select("SELECT COUNT(*) FROM family_rooms WHERE room_id=#{roomId}") int roomFamilyLinks(long roomId);
    @Insert("INSERT INTO users(family_id,username,display_name,role,password_hash) VALUES(#{familyId},#{username},#{displayName},#{role},#{passwordHash})") void addUser(Map<String,Object> row);
    @Select("SELECT * FROM device_types ORDER BY code") List<Map<String,Object>> deviceTypes();
    @Select("SELECT f.*,p.sketch FROM furniture_types f LEFT JOIN template_previews p ON p.code=f.code ORDER BY f.category,f.code") List<Map<String,Object>> furnitureTypes();
    @Select("SELECT f.*,p.sketch FROM furniture_types f LEFT JOIN template_previews p ON p.code=f.code WHERE f.code=#{code}") Map<String,Object> furnitureType(String code);
    @Insert("INSERT INTO furniture_types(code,name,category,default_width,default_height,device_type,model_height,elevation) VALUES(#{code},#{name},#{category},#{defaultWidth},#{defaultHeight},#{deviceType},#{modelHeight},#{elevation})") void addFurnitureType(Map<String,Object> row);
    @Select("SELECT * FROM device_types WHERE code=#{code}") Map<String,Object> deviceType(String code);
    @Update("UPDATE device_types SET capabilities_json=#{caps} WHERE code=#{code}") void updateCaps(@Param("code") String code,@Param("caps") String caps);
    @Insert("INSERT INTO device_types(code,capabilities_json) VALUES(#{code},#{capabilitiesJson})") void addDeviceType(Map<String,Object> row);
    @Select("SELECT * FROM rooms WHERE id=#{id}") Map<String,Object> room(long id);
    @Insert("INSERT INTO rooms(name,width,height,layout_json) VALUES(#{name},#{width},#{height},'{}')")
    @Options(useGeneratedKeys=true,keyProperty="id") void addRoom(Map<String,Object> row);
    @Update("UPDATE rooms SET layout_json=#{json} WHERE id=#{id}") int saveLayout(@Param("id") long id,@Param("json") String json);
    @Select("SELECT layout_json FROM rooms WHERE id=#{id}") String layout(long id);
    @Select("SELECT * FROM furniture WHERE room_id=#{roomId} ORDER BY id") List<Map<String,Object>> furniture(long roomId);
    @Select("SELECT * FROM furniture WHERE id=#{id}") Map<String,Object> item(long id);
    @Select("SELECT COUNT(*) FROM furniture WHERE device_id=#{deviceId}") int deviceLinks(long deviceId);
    @Insert("INSERT INTO furniture(room_id,type,name,x,y,width,height,rotation,device_id,model_height,elevation) VALUES(#{roomId},#{type},#{name},#{x},#{y},#{width},#{height},#{rotation},#{deviceId},#{modelHeight},#{elevation})")
    @Options(useGeneratedKeys=true,keyProperty="id") void addItem(Map<String,Object> row);
    @Update("UPDATE furniture SET name=#{name},x=#{x},y=#{y},width=#{width},height=#{height},rotation=#{rotation},model_height=#{modelHeight},elevation=#{elevation} WHERE id=#{id}") int updateItem(Map<String,Object> row);
    @Select("SELECT id FROM rooms WHERE id=#{id} FOR UPDATE") Long lockRoom(long id);
    @Select("SELECT COUNT(*) FROM furniture WHERE room_id=#{id}") int roomFurnitureCount(long id);
    @Select("SELECT COUNT(*) FROM samples WHERE room_id=#{id}") int roomSampleCount(long id);
    @Delete("DELETE FROM family_rooms WHERE room_id=#{id}") void unlinkRoom(long id);
    @Delete("DELETE FROM comfort_settings WHERE room_id=#{id}") void deleteRoomComfort(long id);
    @Delete("DELETE FROM rooms WHERE id=#{id}") void deleteRoom(long id);
    @Delete("DELETE FROM furniture WHERE id=#{id}") int deleteItem(long id);
    @Select("SELECT * FROM devices ORDER BY id") List<Map<String,Object>> devices();
    @Update("UPDATE devices SET name=#{name},room_id=#{room} WHERE id=#{id}")
    void editDevice(@Param("id") long id,@Param("name") String name,@Param("room") long room);
    @Delete("DELETE FROM devices WHERE id=#{id}") void deleteDevice(long id);
    @Select("SELECT * FROM devices WHERE id=#{id}") Map<String,Object> device(long id);
    @Select("SELECT * FROM devices WHERE room_id=#{roomId} ORDER BY id") List<Map<String,Object>> roomDevices(long roomId);
    @Insert("INSERT INTO devices(room_id,type,name,online,state_json) VALUES(#{roomId},#{type},#{name},#{online},#{stateJson})")
    @Options(useGeneratedKeys=true,keyProperty="id") void addDevice(Map<String,Object> row);
    @Update("UPDATE devices SET online=#{online} WHERE id=#{id}") int setOnline(@Param("id") long id,@Param("online") boolean online);
    @Update("UPDATE devices SET state_json=#{state}, updated_at=CURRENT_TIMESTAMP WHERE id=#{id}") int setState(@Param("id") long id,@Param("state") String state);
    @Insert("INSERT INTO commands(request_id,device_id,capability,requested_value,status) VALUES(#{requestId},#{deviceId},#{capability},#{value},'PENDING')") void addCommand(Map<String,Object> row);
    @Insert("INSERT INTO command_order(request_id) VALUES(#{id})") void addCommandOrder(String id);
    @Insert("INSERT INTO command_attempts(request_id,attempt_count) VALUES(#{id},0)") void addAttempt(String id);
    @Select("SELECT * FROM commands WHERE request_id=#{id}") Map<String,Object> command(String id);
    @Select("SELECT c.* FROM commands c JOIN command_order o ON o.request_id=c.request_id WHERE c.device_id=#{id} ORDER BY o.id DESC LIMIT 1") Map<String,Object> latestCommand(long id);
    @Select("SELECT * FROM commands WHERE device_id=#{deviceId} ORDER BY created_at DESC LIMIT 100") List<Map<String,Object>> commands(long deviceId);
    @Select("SELECT * FROM commands ORDER BY created_at DESC LIMIT 200") List<Map<String,Object>> recentCommands();
    @Insert("INSERT INTO activity_logs(actor,method,path,result_status) VALUES(#{actor},#{method},#{path},#{status})") void addActivity(Map<String,Object> row);
    @Select("SELECT * FROM activity_logs ORDER BY created_at DESC,id DESC LIMIT 200") List<Map<String,Object>> activities();
    @Select("SELECT c.* FROM commands c JOIN command_order o ON o.request_id=c.request_id WHERE c.status='PENDING' ORDER BY o.id LIMIT 100") List<Map<String,Object>> pendingCommands();
    @Select("SELECT COUNT(*) FROM commands WHERE device_id=#{id} AND status IN ('PENDING','DISPATCHED')") int outstanding(long id);
    @Select("SELECT * FROM devices WHERE id=#{id} FOR UPDATE") Map<String,Object> lockDevice(long id);
    @Select("SELECT c.request_id FROM commands c LEFT JOIN command_order o ON o.request_id=c.request_id WHERE o.request_id IS NULL ORDER BY c.created_at,c.request_id") List<String> commandsWithoutOrder();
    @Update("UPDATE commands SET status='TIMEOUT',error_message='模拟器未在规定时间内领取',updated_at=CURRENT_TIMESTAMP WHERE status='PENDING' AND updated_at < #{cutoff}")
    int expireUnclaimed(java.sql.Timestamp cutoff);
    @Select("SELECT * FROM commands WHERE status='DISPATCHED' ORDER BY updated_at LIMIT 100") List<Map<String,Object>> dispatchedCommands();
    @Update("UPDATE commands SET status='DISPATCHED',updated_at=CURRENT_TIMESTAMP WHERE request_id=#{id} AND status='PENDING'") int claim(String id);
    @Update("UPDATE command_attempts SET attempt_count=attempt_count+1 WHERE request_id=#{id}") int incrementAttempt(String id);
    @Select("SELECT attempt_count FROM command_attempts WHERE request_id=#{id}") int attemptCount(String id);
    @Update("UPDATE commands SET status='PENDING',updated_at=CURRENT_TIMESTAMP WHERE request_id=#{id} AND status='DISPATCHED'") int retry(String id);
    @Select("SELECT COUNT(*) FROM commands newer JOIN command_order newer_order ON newer.request_id=newer_order.request_id JOIN command_order current_order ON current_order.request_id=#{requestId} WHERE newer.device_id=#{deviceId} AND newer.capability=(SELECT capability FROM commands WHERE request_id=#{requestId}) AND newer.status='SUCCESS' AND newer_order.id>current_order.id")
    int newerSuccess(@Param("deviceId") long deviceId,@Param("requestId") String requestId);
    @Insert("INSERT INTO device_state_history(device_id,request_id,capability,actual_value,state_json) VALUES(#{deviceId},#{requestId},#{capability},#{actualValue},#{stateJson})") void addStateHistory(Map<String,Object> row);
    @Select("SELECT * FROM device_state_history WHERE device_id=#{deviceId} ORDER BY id DESC LIMIT 100") List<Map<String,Object>> stateHistory(long deviceId);
    @Update("UPDATE commands SET status=#{status},actual_value=#{actualValue},error_message=#{errorMessage},updated_at=CURRENT_TIMESTAMP WHERE request_id=#{requestId} AND status='DISPATCHED'") int finishCommand(Map<String,Object> row);
    @Update("UPDATE commands SET status='TIMEOUT',error_message='设备未在规定时间内回报',updated_at=CURRENT_TIMESTAMP WHERE request_id=#{id} AND status='DISPATCHED'") int timeout(String id);
    @Insert("INSERT INTO samples(sensor_id,room_id,temperature,humidity) VALUES(#{sensorId},#{roomId},#{temperature},#{humidity})") void addSample(Map<String,Object> row);
    @Select("SELECT * FROM samples WHERE room_id=#{room} AND sensor_id=#{sensor} ORDER BY sampled_at DESC,id DESC LIMIT 100")
    List<Map<String,Object>> sensorSamples(@Param("room") long room,@Param("sensor") long sensor);
    @Select("SELECT * FROM samples WHERE room_id=#{room} AND sensor_id=#{sensor} ORDER BY sampled_at DESC,id DESC LIMIT 1")
    Map<String,Object> sensorSample(@Param("room") long room,@Param("sensor") long sensor);
    @Select("SELECT * FROM samples WHERE room_id=#{roomId} ORDER BY sampled_at DESC,id DESC LIMIT 1") Map<String,Object> latestSample(long roomId);
    @Select("SELECT * FROM samples WHERE room_id=#{roomId} ORDER BY sampled_at DESC,id DESC LIMIT 100") List<Map<String,Object>> samples(long roomId);
    @Select("SELECT COUNT(*) FROM rooms") int roomCount();
    @Select("SELECT * FROM environment_snapshot WHERE id=1") Map<String,Object> environment();
    @Insert("INSERT INTO environment_snapshot(id,outdoor_temperature,season,light_level) VALUES(1,#{outdoorTemperature},#{season},#{lightLevel})") void addEnvironment(Map<String,Object> row);
    @Update("UPDATE environment_snapshot SET outdoor_temperature=#{outdoorTemperature},season=#{season},light_level=#{lightLevel},updated_at=CURRENT_TIMESTAMP WHERE id=1") int setEnvironment(Map<String,Object> row);
    @Select("SELECT * FROM comfort_settings WHERE room_id=#{roomId}") Map<String,Object> comfort(long roomId);
    @Insert("INSERT INTO comfort_settings(room_id,min_temperature,max_temperature,manual_override) VALUES(#{roomId},#{minTemperature},#{maxTemperature},#{manualOverride})") void addComfort(Map<String,Object> row);
    @Update("UPDATE comfort_settings SET min_temperature=#{minTemperature},max_temperature=#{maxTemperature},manual_override=#{manualOverride} WHERE room_id=#{roomId}") int setComfort(Map<String,Object> row);
}
