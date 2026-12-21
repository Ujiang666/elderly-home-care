package com.elderlyhomecare.backend;

import static org.junit.jupiter.api.Assertions.*;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootTest(properties={"app.compact-fixture=true","spring.datasource.url=jdbc:h2:mem:care_tests;DB_CLOSE_DELAY=-1;MODE=MySQL"})
@Transactional
class CareServiceTest {
    @Autowired Store db;
    @Autowired CareService service;
    @Autowired TemperatureAdviceService temperature;
    @Autowired JdbcTemplate jdbc;
    @Autowired CareController controller;

    @Test void modelDimensionsSurviveCreationAndPartialUpdates() {
        service.addFurnitureType(Map.of("code","FRIDGE","name","冰箱","category","家具",
            "defaultWidth",70,"defaultHeight",65,"modelHeight",180,"elevation",0));
        long room = service.number(service.field(db.rooms().get(0),"ID"),"id");
        var item = service.addItem(Map.of("type","FRIDGE","name","冰箱","roomId",room,"x",0,"y",0));
        long id = service.number(service.field(item,"ID"),"id");
        assertEquals(180,service.output(db.item(id)).get("modelHeight"));
        service.updateItem(id,Map.of("modelHeight",175,"elevation",12));
        service.updateItem(id,Map.of("x",10));
        assertEquals(175,service.output(db.item(id)).get("modelHeight"));
        assertEquals(12,service.output(db.item(id)).get("elevation"));
        assertThrows(IllegalArgumentException.class,()->service.updateItem(id,Map.of("elevation",-1)));
        assertThrows(IllegalArgumentException.class,()->service.updateItem(id,Map.of("modelHeight",0)));
    }

    @Test void commandOnlyChangesStateAfterSimulatorReport() {
        assertEquals(16,db.devices().size());
        assertNotNull(db.firstFamily());
        assertEquals(3,db.users().size());
        assertFalse(String.valueOf(service.field(db.user("elder"),"PASSWORD_HASH")).contains("elder-demo"));
        Map<String,Object> device=db.devices().stream().filter(d->"AC".equals(service.field(d,"TYPE"))).findFirst().orElseThrow();
        long id=service.number(service.field(device,"ID"),"id");
        String before=String.valueOf(service.field(device,"STATE_JSON"));
        Map<String,Object> command=service.submit(id,Map.of("capability","targetTemperature","value",24));
        assertEquals(before,service.field(db.device(id),"STATE_JSON"));
        String requestId=String.valueOf(service.field(command,"REQUEST_ID"));
        service.claim(requestId);
        service.report(requestId,Map.of("status","SUCCESS","actualValue",24,"attempt",1));
        assertEquals("SUCCESS",service.field(db.command(requestId),"STATUS"));
        assertEquals(24,service.decode(String.valueOf(service.field(db.device(id),"STATE_JSON"))).get("targetTemperature"));
        assertThrows(ApiException.class,()->service.report(requestId,Map.of("status","SUCCESS","actualValue",25,"attempt",1)));
    }

    @Test void fanSpeedAndColorTemperatureRequireValidValuesAndSuccessfulReports() {
        verifyNewCapability("AC","fanSpeed","HIGH","TURBO");
        verifyNewCapability("LIGHT","colorTemperature",5200,8000);
    }

    private void verifyNewCapability(String type,String key,Object value,Object invalid) {
        var device=db.devices().stream().filter(d->type.equals(service.field(d,"TYPE"))).findFirst().orElseThrow();
        long id=((Number)service.field(device,"ID")).longValue();
        assertThrows(IllegalArgumentException.class,()->service.submit(id,Map.of("capability",key,"value",invalid)));
        var command=service.submit(id,Map.of("capability",key,"value",value));
        String requestId=String.valueOf(service.field(command,"REQUEST_ID"));
        service.claim(requestId);
        service.report(requestId,Map.of("status","SUCCESS","actualValue",value,"attempt",1));
        assertEquals(value,service.decode(String.valueOf(service.field(db.device(id),"STATE_JSON"))).get(key));
    }

    @Test void registersDeviceTemplateAndCapabilitiesTogether() {
        var caps=Map.of("power",Map.of("type","boolean","writable",true));
        var body=Map.<String,Object>of("code","FAN","name","风扇","category","设备",
            "defaultWidth",40,"defaultHeight",30,"deviceType","FAN","capabilities",caps);
        service.addFurnitureType(body);
        assertEquals("FAN",service.field(db.furnitureType("FAN"),"DEVICE_TYPE"));
        assertNotNull(db.deviceType("FAN"));
        assertThrows(ApiException.class,()->service.addFurnitureType(body));
    }

    @Test void newAirConditionerHasIndependentStateAndFurnitureLink() {
        int originalCount = db.devices().size();
        var existing = db.devices().stream().filter(d -> "AC".equals(service.field(d,"TYPE"))).findFirst().orElseThrow();
        long room = service.number(service.field(existing,"ROOM_ID"),"roomId");
        var item = service.addItem(Map.of("type","AC","name","第二台空调","roomId",room,"x",10,"y",20,"createDevice",true));
        long id = service.number(service.field(item,"DEVICE_ID"),"deviceId");
        assertEquals(originalCount + 1, db.devices().size());
        assertEquals(1, db.deviceLinks(id));
        String request = String.valueOf(service.field(service.submit(id,Map.of("capability","power","value",true)),"REQUEST_ID"));
        service.claim(request);
        service.report(request,Map.of("status","SUCCESS","actualValue",true,"attempt",1));
        assertEquals(true, service.decode(String.valueOf(service.field(db.device(id),"STATE_JSON"))).get("power"));
        long oldId = service.number(service.field(existing,"ID"),"id");
        assertEquals(service.field(existing,"STATE_JSON"),service.field(db.device(oldId),"STATE_JSON"));
    }

    @Test void deletesOnlyEmptyRooms() {
        var room = service.addRoom(Map.of("name","测试空房间","width",400,"height",300));
        long id = service.number(service.field(room,"ID"),"id");
        service.deleteRoom(id);
        assertNull(db.room(id));
        assertThrows(ApiException.class, () -> service.deleteRoom(id));
        long occupied = service.number(service.field(db.devices().get(0),"ROOM_ID"),"roomId");
        assertThrows(ApiException.class, () -> service.deleteRoom(occupied));
        assertNotNull(db.room(occupied));
    }

    @Test void samplesStayInTheirOwnRooms() {
        var sensors=db.devices().stream().filter(d->"SENSOR".equals(service.field(d,"TYPE"))).toList();
        assertEquals(2,sensors.size());
        long a=service.number(service.field(sensors.get(0),"ID"),"id");
        long b=service.number(service.field(sensors.get(1),"ID"),"id");
        long ra=service.number(service.field(sensors.get(0),"ROOM_ID"),"roomId");
        long rb=service.number(service.field(sensors.get(1),"ROOM_ID"),"roomId");
        service.sample(a,Map.of("temperature",24,"humidity",50));
        service.sample(b,Map.of("temperature",28,"humidity",65));
        assertEquals(24.0,((Number)service.field(db.latestSample(ra),"TEMPERATURE")).doubleValue());
        assertEquals(28.0,((Number)service.field(db.latestSample(rb),"TEMPERATURE")).doubleValue());
        @SuppressWarnings("unchecked") Map<String,Object> advice=(Map<String,Object>)temperature.advise(ra).get("input");
        assertEquals(24.0,((Number)advice.get("temperature")).doubleValue());
        assertEquals("SPRING",advice.get("season"));
        assertEquals(false,advice.get("manualOverride"));
    }

    @Test void lateReportsOnlyLoseToNewerCommandsForTheSameCapability() {
        Map<String,Object> device=db.devices().stream().filter(d->"AC".equals(service.field(d,"TYPE"))).findFirst().orElseThrow();
        long id=service.number(service.field(device,"ID"),"id");
        String oldTemp=String.valueOf(service.field(service.submit(id,Map.of("capability","targetTemperature","value",23)),"REQUEST_ID"));
        String newPower=String.valueOf(service.field(service.submit(id,Map.of("capability","power","value",true)),"REQUEST_ID"));
        service.claim(oldTemp);service.claim(newPower);
        service.report(newPower,Map.of("status","SUCCESS","actualValue",true,"attempt",1));
        service.report(oldTemp,Map.of("status","SUCCESS","actualValue",23,"attempt",1));
        Map<String,Object> state=service.decode(String.valueOf(service.field(db.device(id),"STATE_JSON")));
        assertEquals(true,state.get("power"));
        assertEquals(23,state.get("targetTemperature"));
        assertEquals(2,db.stateHistory(id).size());

        String older=String.valueOf(service.field(service.submit(id,Map.of("capability","targetTemperature","value",22)),"REQUEST_ID"));
        String newer=String.valueOf(service.field(service.submit(id,Map.of("capability","targetTemperature","value",25)),"REQUEST_ID"));
        service.claim(older);service.claim(newer);
        service.report(newer,Map.of("status","SUCCESS","actualValue",25,"attempt",1));
        service.report(older,Map.of("status","SUCCESS","actualValue",22,"attempt",1));
        assertEquals(25,service.decode(String.valueOf(service.field(db.device(id),"STATE_JSON"))).get("targetTemperature"));
        assertEquals(3,db.stateHistory(id).size());
    }

    @Test void rejectsOfflineAndOutOfRangeCommandsAndOfflineSamples() {
        Map<String,Object> ac=db.devices().stream().filter(d->"AC".equals(service.field(d,"TYPE"))).findFirst().orElseThrow();
        long acId=service.number(service.field(ac,"ID"),"id");
        assertThrows(IllegalArgumentException.class,()->service.submit(acId,Map.of("capability","targetTemperature","value",35)));
        db.setOnline(acId,false);
        assertThrows(ApiException.class,()->service.submit(acId,Map.of("capability","power","value",true)));
        Map<String,Object> sensor=db.devices().stream().filter(d->"SENSOR".equals(service.field(d,"TYPE"))).findFirst().orElseThrow();
        long sensorId=service.number(service.field(sensor,"ID"),"id");
        db.setOnline(sensorId,false);
        assertThrows(ApiException.class,()->service.sample(sensorId,Map.of("temperature",24,"humidity",50)));
    }

    @Test void rejectsIncompleteDeviceCapabilityConfiguration() {
        assertThrows(IllegalArgumentException.class,()->service.addDeviceType(Map.of("code","BROKEN",
            "capabilities",Map.of("speed",Map.of("type","number","writable",true)))));
    }

    @Test void categoryFilterUsesFurnitureTypeCategory() {
        long roomId=service.number(service.field(db.rooms().get(0),"ID"),"id");
        service.addItem(Map.of("roomId",roomId,"type","BED","name","分类测试床","x",10,"y",10));
        assertEquals(1,controller.furniture(roomId,null,"家具","分类测试").size());
        assertTrue(controller.furniture(roomId,null,"设备","分类测试").isEmpty());
    }

    @Test void retriesOnceThenTimesOutAndRejectsLateAttempt() {
        Map<String,Object> ac=db.devices().stream().filter(d->"AC".equals(service.field(d,"TYPE"))).findFirst().orElseThrow();
        long acId=service.number(service.field(ac,"ID"),"id");
        String id=String.valueOf(service.field(service.submit(acId,Map.of("capability","power","value",true)),"REQUEST_ID"));
        service.claim(id);
        jdbc.update("UPDATE commands SET updated_at=TIMESTAMP '2000-01-01 00:00:00' WHERE request_id=?",id);
        service.expireCommands();
        assertEquals("PENDING",service.field(db.command(id),"STATUS"));
        service.claim(id);
        assertThrows(ApiException.class,()->service.report(id,Map.of("status","SUCCESS","actualValue",true,"attempt",1)));
        jdbc.update("UPDATE commands SET updated_at=TIMESTAMP '2000-01-01 00:00:00' WHERE request_id=?",id);
        service.expireCommands();
        assertEquals("TIMEOUT",service.field(db.command(id),"STATUS"));
        assertThrows(ApiException.class,()->service.report(id,Map.of("status","SUCCESS","actualValue",true,"attempt",2)));
    }

    @Test
    @Transactional(propagation=Propagation.NOT_SUPPORTED)
    void invalidBulkImportRollsBackAllRows() {
        long roomId=service.number(service.field(db.rooms().get(0),"ID"),"id");
        int before=db.furniture(roomId).size();
        assertThrows(IllegalArgumentException.class,()->service.importItems(roomId,java.util.List.of(
            Map.of("type","BED","name","测试床","x",10,"y",10,"width",100,"height",100),
            Map.of("type","BED","name","越界床","x",99999,"y",10,"width",100,"height",100))));
        assertEquals(before,db.furniture(roomId).size());
    }

}
