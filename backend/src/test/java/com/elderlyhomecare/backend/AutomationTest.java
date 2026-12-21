package com.elderlyhomecare.backend;

import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(properties="spring.datasource.url=jdbc:h2:mem:care_tests;DB_CLOSE_DELAY=-1;MODE=MySQL")
@Transactional
class AutomationTest {
    @Autowired AutomationService automation;
    @Autowired TemperatureAdviceService climate;
    @Autowired CareService care;
    @Autowired SceneService scenes;
    @Autowired CareEvents events;
    @Autowired Store db;

    private void environment(String clock) {
        automation.environment(Map.of("outdoorTemperature",5,"season","WINTER","lightLevel",10,
            "simTime","2026-12-21T"+clock+":00+08:00"));
    }

    private void presence(boolean present,int level,String clock) {
        automation.sensor(14,Map.of("presence",present,"activityLevel",level,"simTime","2026-12-21T"+clock+":00+08:00"),false);
    }

    private void complete() {
        for(var command:care.outputList(db.pendingCommands())) {
            String id=command.get("requestId").toString();
            var claimed=care.claim(id);
            String raw=command.get("requestedValue").toString();
            Object value=switch(command.get("capability").toString()) {
                case "power" -> Boolean.valueOf(raw);
                case "mode" -> raw;
                default -> Double.valueOf(raw);
            };
            care.report(id,Map.of("attempt",claimed.get("attempt"),"status","SUCCESS","actualValue",value));
        }
    }

    @Test void heatHumidityAndManualOverride() {
        environment("09:00");
        automation.sample(3,Map.of("temperature",15.5,"humidity",85));
        assertEquals(22.0,climate.advise(1).get("targetTemperature"));
        assertEquals("HEAT",climate.advise(1).get("action"));
        assertEquals(List.of("mode","targetTemperature","power"),care.outputList(db.pendingCommands()).stream().map(c->c.get("capability")).toList());
        assertEquals(0,db.outstanding(2));
        automation.tick();
        assertEquals(3,db.outstanding(1));
        complete();
        automation.sample(3,Map.of("temperature",21,"humidity",45));
        assertEquals("HOLD",climate.advise(1).get("action"));
        assertEquals(0,db.outstanding(1));
        automation.command(1,Map.of("capability","power","value",false));
        complete();
        automation.sample(3,Map.of("temperature",22,"humidity",85));
        assertEquals("PAUSED_MANUAL",climate.advise(1).get("action"));
        environment("10:01");
        assertEquals("DEHUMIDIFY",climate.advise(1).get("action"));
        complete();
        automation.online(3,false);
        assertEquals("PAUSED_SENSOR",climate.advise(1).get("action"));
    }

    @Test void scenePartialAndDebounce() {
        automation.online(2,false);
        var run=scenes.execute(1,"elder");
        assertEquals(run.get("executionId"),scenes.execute(1,"elder").get("executionId"));
        complete();
        automation.tick();
        assertEquals("PARTIAL",scenes.execution(run.get("executionId").toString()).get("status"));
        assertEquals(1,scenes.history(1).size());
    }

    @Test void scheduledAndSensorEdges() {
        environment("21:40");
        presence(false,0,"21:41");
        environment("22:31");
        assertEquals(1,scenes.history(3).size());
        automation.sensor(15,Map.of("presence",false,"activityLevel",0),false);
        environment("23:32");
        automation.tick();
        assertEquals(1,scenes.history(2).size());
        assertEquals(1,scenes.history(3).size());
    }

    @Test void nightLightAndDaytime() {
        var elder=new TestingAuthenticationToken("elder","","ROLE_ELDER");
        var admin=new TestingAuthenticationToken("child","","ROLE_CHILD");
        environment("02:00");
        presence(true,2,"02:01");
        assertEquals(2,db.outstanding(8));
        complete();
        presence(true,1,"02:02");
        presence(false,0,"02:03");
        assertEquals(0,db.outstanding(8));
        assertEquals(1,events.alerts(elder,"open").size());
        assertTrue(events.alerts(admin,"all").isEmpty());
        environment("02:04");
        assertEquals(1,db.outstanding(8));
        environment("09:01");
        assertEquals("INACTIVITY",events.alerts(admin,"open").getFirst().get("type"));
        presence(true,1,"09:02");
        assertTrue(events.alerts(admin,"open").isEmpty());
    }

    @Test void sceneEditsAndDeletion() {
        var body=new HashMap<String,Object>();
        body.put("name","阅读");
        body.put("trigger",Map.of("type","MANUAL"));
        body.put("actions",List.of(Map.of("deviceId",5,"capability","brightness","value",50)));
        long id=(Long)scenes.save(null,body,false).get("id");
        body.put("actions",List.of(Map.of("deviceId",5,"capability","brightness","value",80)));
        scenes.save(id,body,false);
        scenes.execute(id,"elder");
        assertEquals("80",care.field(db.latestCommand(5),"REQUESTED_VALUE"));
        complete();
        automation.tick();
        assertEquals("SUCCESS",scenes.history(id).getFirst().get("status"));
        scenes.save(id,Map.of("enabled",false),true);
        scenes.delete(id);
        assertEquals(3,scenes.list().size());
    }

    @Test void vacancyAndManualResume() {
        environment("10:00");
        automation.settings(Map.of("vacancyOffMinutes",5));
        presence(false,0,"10:01");
        automation.command(5,Map.of("capability","power","value",true));
        complete();
        environment("10:07");
        assertEquals("false",care.field(db.latestCommand(5),"REQUESTED_VALUE"));
        automation.comfort(1,Map.of("manualOverride",true,"minutes",15),true);
        automation.sample(3,Map.of("temperature",29,"humidity",80));
        assertEquals(0,db.outstanding(1));
        automation.comfort(1,Map.of("manualOverride",false),true);
        assertEquals("COOL",climate.advise(1).get("action"));
        assertEquals(3,db.outstanding(1));
    }

    @Test void alertDedupAndAccountIsolation() {
        var elder=new TestingAuthenticationToken("elder","","ROLE_ELDER");
        var admin=new TestingAuthenticationToken("child","","ROLE_CHILD");
        automation.sensor(16,Map.of("alarm",true),true);
        automation.sensor(16,Map.of("alarm",true),true);
        var alerts=events.alerts(admin,"open");
        assertEquals(1,alerts.size());
        assertEquals(2,alerts.getFirst().get("count"));
        events.read((Long)alerts.getFirst().get("id"),admin);
        assertTrue(events.alerts(admin,"open").isEmpty());
        assertEquals(1,events.alerts(elder,"open").size());
        automation.online(2,false);
        assertEquals("DEVICE_OFFLINE",events.alerts(admin,"open").getFirst().get("type"));
        automation.sensor(16,Map.of("alarm",false),true);
        assertTrue(events.alerts(elder,"open").isEmpty());
    }
}
