package com.elderlyhomecare.backend;

import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(properties={"app.compact-fixture=true","spring.datasource.url=jdbc:h2:mem:care_tests;DB_CLOSE_DELAY=-1;MODE=MySQL"})
@Transactional
class AutomationTest {
    @Autowired AutomationService automation;
    @Autowired TemperatureAdviceService climate;
    @Autowired CareService care;
    @Autowired SceneService scenes;
    @Autowired CareEvents events;
    @Autowired Store db;
    @Autowired CareRuntime runtime;
    @Autowired org.springframework.jdbc.core.JdbcTemplate sql;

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

    private long activeClimate(String type) {
        return events.alerts(new TestingAuthenticationToken("child","","ROLE_CHILD"),"all").stream()
            .filter(a->type.equals(a.get("type")) && a.get("resolvedAt")==null).count();
    }

    @Test void sustainedClimateAlerts() {
        environment("09:00");
        automation.settings(Map.of("tempLow",17,"tempHigh",28,"humidityAlert",75,"lowMinutes",2,"highMinutes",2,"humidMinutes",2));
        automation.sample(3,Map.of("temperature",16,"humidity",45));
        environment("09:01");
        automation.sample(3,Map.of("temperature",16,"humidity",45));
        assertEquals(0,activeClimate("TEMP_LOW"));
        environment("09:03");
        automation.sample(3,Map.of("temperature",16,"humidity",45));
        assertEquals(1,activeClimate("TEMP_LOW"));
        automation.sample(3,Map.of("temperature",29,"humidity",78));
        assertEquals(0,activeClimate("TEMP_LOW"));
        environment("09:06");
        automation.sample(3,Map.of("temperature",29,"humidity",78));
        assertEquals(1,activeClimate("TEMP_HIGH"));
        assertEquals(1,activeClimate("HUMID_HIGH"));
        automation.sample(3,Map.of("temperature",28,"humidity",75));
        assertEquals(0,activeClimate("TEMP_HIGH"));
        assertEquals(0,activeClimate("HUMID_HIGH"));
        assertThrows(IllegalArgumentException.class,()->automation.settings(Map.of("tempHigh",17)));
    }

    @Test void weakHeatingAndSensorLoss() {
        environment("09:00");
        automation.sample(3,Map.of("temperature",15,"humidity",45));
        complete();
        environment("09:01");
        environment("09:32");
        automation.sample(3,Map.of("temperature",15.2,"humidity",45));
        assertEquals(1,activeClimate("AC_WEAK"));
        automation.sample(3,Map.of("temperature",15.6,"humidity",45));
        assertEquals(0,activeClimate("AC_WEAK"));
        automation.online(3,false);
        environment("09:33");
        environment("09:39");
        assertEquals(1,activeClimate("CLIMATE_PAUSED"));
        automation.online(3,true);
        automation.sample(3,Map.of("temperature",21,"humidity",45));
        assertEquals(0,activeClimate("CLIMATE_PAUSED"));
    }

    @Test void adjustingAcPreservesSelectedDeadline() {
        environment("10:00");
        var end=automation.comfort(1,Map.of("manualOverride",true,"minutes",120),true).get("manualOverrideUntil");
        assertNotNull(end);
        environment("10:12");
        automation.command(1,Map.of("capability","targetTemperature","value",25));
        assertEquals(end,automation.comfort(1,null,false).get("manualOverrideUntil"));
        environment("12:01");
        assertEquals(false,automation.comfort(1,null,false).get("manualOverride"));
    }

    @Test void seasonalBandsHumidityAndPrimarySelection() {
        environment("09:00");
        automation.sample(3,Map.of("temperature",20,"humidity",45));
        assertEquals(20.0,climate.advise(1).get("targetTemperature"));
        automation.sample(3,Map.of("temperature",20,"humidity",85));
        assertEquals(20.5,climate.advise(1).get("targetTemperature"));
        automation.comfort(1,Map.of("minTemperature",25,"maxTemperature",27,"season","SUMMER"),false);
        assertEquals(20.5,climate.advise(1).get("targetTemperature"));
        long sensor=((Number)care.addDevice(Map.of("name","extra sensor","type","SENSOR","roomId",1,"state",Map.of())).get("id")).longValue();
        long ac=((Number)care.addDevice(Map.of("name","extra ac","type","AC","roomId",1,"state",Map.of("power",false))).get("id")).longValue();
        automation.comfort(1,Map.of("sensorId",sensor,"acDeviceId",ac),false);
        assertEquals(sensor,automation.sensorId(1));
        automation.sample(sensor,Map.of("temperature",15,"humidity",45));
        automation.sample(3,Map.of("temperature",28,"humidity",45));
        assertEquals("HEAT",climate.advise(1).get("action"));
        assertTrue(db.outstanding(ac)>0);
    }

    @Test void recommendedScenesAreIdempotent() {
        sql.update("DELETE FROM scenes");
        scenes.recommend();
        var first=scenes.list();
        assertEquals(3,first.size());
        scenes.recommend();
        assertEquals(first,scenes.list());
    }

    @Test void lightingInNewRoomUsesAssignedRole() {
        environment("09:00");
        Object room=care.field(care.addRoom(Map.of("name","Study","width",300,"height",300)),"ID");
        long lamp=((Number)care.addDevice(Map.of("roomId",room,"name","Reading","type","LIGHT","state",Map.of("power",false))).get("id")).longValue();
        long detector=((Number)care.addDevice(Map.of("roomId",room,"name","Detector","type","PRESENCE","state",Map.of())).get("id")).longValue();
        automation.lightingRoles(Map.of(String.valueOf(lamp),"MAIN"));
        automation.sensor(detector,Map.of("presence",true,"activityLevel",2,"simTime","2026-12-21T09:01:00+08:00"),false);
        assertTrue(db.outstanding(lamp)>0);
    }

    @Autowired Habits habits;

    @Test void demoPreferencesFollowSleepAndClear() {
        environment("09:00");
        assertEquals(2L,habits.simulate(Map.of("mode","generate")).get("suggestions"));
        assertEquals(2,habits.list().size());
        for(var item:habits.list()) {
            assertTrue(item.demo());
            assertEquals(3,item.evidence().size());
            habits.decide(item.id(),Map.of("demo",true,"action","accept","value",item.value()));
        }
        assertTrue(habits.list().stream().allMatch(Habits.Suggestion::accepted));
        var run=scenes.execute(3,"elder");
        assertTrue(((List<?>)run.get("steps")).stream().anyMatch(s->s instanceof Map<?,?> m && "brightness".equals(m.get("capability")) && Integer.valueOf(15).equals(m.get("value"))));
        assertEquals(22.0,climate.advise(1).get("targetTemperature"));
        habits.simulate(Map.of("mode","clear"));
        assertTrue(habits.list().isEmpty());
        assertNull(Habits.preference(runtime.load(false),1));
    }

    @Test void onlyDistinctSuccessfulElderEveningsCount() {
        var auth=org.springframework.security.core.context.SecurityContextHolder.getContext();
        try {
            for(int day:new int[]{17,18,18,19,20,21}) {
                var ctx=runtime.load(true);
                ctx.sync(Map.of("simTime","2026-12-"+day+"T21:30:00+08:00"));
                ctx.save();
                auth.setAuthentication(new TestingAuthenticationToken("account","",day==17?"ROLE_CHILD":"ROLE_ELDER"));
                var command=automation.command(1,Map.of("capability","targetTemperature","value",day==19?21.5:22));
                if(day==20) {
                    String id=command.get("requestId").toString();
                    var claimed=care.claim(id);
                    care.report(id,Map.of("attempt",claimed.get("attempt"),"status","FAILED","message","test"));
                } else complete();
                if(day<21) assertTrue(habits.list().isEmpty());
            }
            var item=habits.list().getFirst();
            assertFalse(item.demo());
            assertEquals(3,item.evidence().size());
            habits.decide(1,Map.of("action","ignore"));
            assertTrue(habits.list().isEmpty());
        } finally { auth.setAuthentication(null); }
    }

    @Test void awayAlerts() {
        environment("08:00");
        presence(false,0,"08:01");
        assertFalse(scenes.check(2).get("warning").isEmpty());
        scenes.execute(2,"elder");
        automation.sample(3,Map.of("temperature",14,"humidity",90));
        environment("12:00");
        automation.sample(3,Map.of("temperature",14,"humidity",90));
        for(String type:List.of("TEMP_LOW","HUMID_HIGH","INACTIVITY")) assertEquals(0,activeClimate(type));
        automation.sample(3,Map.of("temperature",5,"humidity",40));
        environment("12:06");
        automation.sample(3,Map.of("temperature",5,"humidity",40));
        assertEquals(1,activeClimate("TEMP_EXTREME"));
        presence(true,0,"12:07");
        assertEquals(0,activeClimate("INACTIVITY"));
    }

    @Test void failedBatches() {
        environment("09:00");
        automation.settings(Map.of("failureLimit",2));
        for(int i=0;i<2;i++) {
            automation.sample(3,Map.of("temperature",14,"humidity",40));
            assertEquals(0,activeClimate("AC_FAILED"));
            for(var cmd:care.outputList(db.pendingCommands())) {
                String id=cmd.get("requestId").toString();
                var claimed=care.claim(id);
                care.report(id,Map.of("attempt",claimed.get("attempt"),"status","FAILED","reason","test"));
            }
        }
        automation.sample(3,Map.of("temperature",14,"humidity",40));
        assertEquals(1,activeClimate("AC_FAILED"));
        complete();
        automation.sample(3,Map.of("temperature",14,"humidity",40));
        assertEquals(0,activeClimate("AC_FAILED"));
    }

    @Autowired FamilyMembers members;
    @Test void independentAccess(){
        var owner=new TestingAuthenticationToken("elder","","ROLE_ELDER");
        var a=new TestingAuthenticationToken("child","","ROLE_CHILD");
        var b=new TestingAuthenticationToken("sister","","ROLE_CHILD");
        events.share(owner,true);
        var join=new FamilyMembers.Join("sister","sister-demo",members.invite(owner).get("code").toString());
        members.join(join);
        assertThrows(IllegalArgumentException.class,()->members.join(join));
        assertFalse(events.details(b));
        assertTrue(events.details(a));
        events.share(owner,"sister",true);
        events.share(owner,false);
        assertTrue(events.details(b));
        assertFalse(events.details(a));
        members.remove(owner,"sister");
        assertFalse(events.details(b));
        assertEquals(1,members.members(owner).size());
    }

    @Test void privacyAndNotificationLimits() {
        var admin=new TestingAuthenticationToken("child","","ROLE_CHILD");
        var elder=new TestingAuthenticationToken("elder","","ROLE_ELDER");
        assertFalse(events.details(admin));
        events.share(elder,true);
        assertTrue(events.details(admin));
        events.share(elder,false);
        assertFalse(events.details(admin));
        environment("10:00");
        for(int i=0;i<10;i++) {
            automation.online(7,false);
            automation.online(7,true);
        }
        assertEquals(1,events.alerts(admin,"all").stream().filter(x->!Boolean.TRUE.equals(x.get("silent"))).count());
        for(int id:List.of(8,9,10)) automation.online(id,false);
        assertEquals(2,events.alerts(admin,"open").size());
        long id=((Number)events.alerts(admin,"open").getFirst().get("id")).longValue();
        events.markFalse(id,admin);
        assertEquals(1,events.alerts(admin,"open").size());
        events.undoFalse(id,admin);
        assertEquals(2,events.alerts(admin,"open").size());
        environment("23:00");
        automation.sensor(16,Map.of("alarm",true),true);
        assertEquals("GAS",events.alerts(admin,"open").getFirst().get("type"));
        long gas=care.number(events.alerts(admin,"open").getFirst().get("id"),"id");
        assertThrows(ApiException.class,()->events.markFalse(gas,admin));
    }

    @Test void deviceLifecycle() {
        var device=care.addDevice(Map.of("roomId",1,"name","灯甲","type","LIGHT","state",Map.of("power",false)));
        long id=care.number(device.get("id"),"id");
        automation.changeDevice(id,Map.of("name","灯乙","roomId",2));
        assertEquals("灯乙",care.field(db.device(id),"NAME"));
        assertEquals(2L,care.number(care.field(db.device(id),"ROOM_ID"),"room"));
        automation.command(id,Map.of("capability","power","value",true));
        complete();
        automation.changeDevice(id,null);
        assertNull(db.device(id));
        assertThrows(ApiException.class,()->automation.changeDevice(2,null));
        assertNotNull(db.device(2));
    }

    @Test void roomLightAndHistory() {
        automation.environment(Map.of("outdoorTemperature",5,"season","WINTER","lightLevel",80,
            "roomLightLevels",Map.of("1",5,"2",90),"simTime","2026-12-21T10:00:00+08:00"));
        presence(true,1,"10:01");
        automation.sensor(15,Map.of("presence",true,"activityLevel",1),false);
        assertEquals(1,db.outstanding(5));
        assertEquals(0,db.outstanding(6));
        assertEquals(0,db.outstanding(7));
        complete();
        automation.command(5,Map.of("capability","power","value",false));
        complete();
        presence(true,1,"10:02");
        assertEquals(0,db.outstanding(5));
        automation.sensor(16,Map.of("alarm",true),true);
        assertEquals(2,db.stateHistory(14).size());
        assertEquals("true",care.field(db.stateHistory(16).getFirst(),"ACTUAL_VALUE"));
    }

    @Test void indoorCorrectionAndSeasonLimits() {
        environment("09:00");
        care.setComfort(1,Map.of("minTemperature",18,"maxTemperature",26));
        automation.sample(3,Map.of("temperature",15,"humidity",45));
        assertEquals(20.5,climate.advise(1).get("targetTemperature"));
        automation.sample(3,Map.of("temperature",23,"humidity",45));
        assertEquals(19.5,climate.advise(1).get("targetTemperature"));
        care.setComfort(1,Map.of("minTemperature",24,"maxTemperature",26));
        assertEquals(22.0,climate.advise(1).get("targetTemperature"));
    }

    @Test void heatHumidityAndManualOverride() {
        environment("09:00");
        automation.sample(3,Map.of("temperature",15.5,"humidity",85));
        assertEquals(21.0,climate.advise(1).get("targetTemperature"));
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
        automation.sample(3,Map.of("temperature",20,"humidity",85));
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

    @Test void stationaryResidentRestoresHeat(){
        environment("09:00");
        scenes.execute(2,"elder");
        complete();
        automation.sample(3,Map.of("temperature",12.8,"humidity",41));
        assertEquals("OFF",climate.advise(1).get("action"));
        presence(false,0,"09:01");
        assertEquals("OFF",climate.advise(1).get("action"));
        presence(true,0,"09:02");
        automation.tick();
        assertEquals("HEAT",climate.advise(1).get("action"));
        assertTrue(db.outstanding(1)>0);
    }

    @Test void awayWaitsForLastRoom(){
        environment("09:00");
        automation.sensor(15,Map.of("presence",false,"activityLevel",0),false);
        environment("10:01");
        assertEquals(0,scenes.history(2).size());
        presence(true,0,"10:02");
        environment("11:04");
        assertEquals(0,scenes.history(2).size());
        presence(false,0,"11:05");
        environment("12:04");
        assertEquals(0,scenes.history(2).size());
        environment("12:06");
        automation.tick();
        assertEquals(1,scenes.history(2).size());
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
        assertTrue(events.alerts(elder,"open").isEmpty());
        assertEquals(true,events.alerts(elder,"all").getFirst().get("silent"));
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
        body.put("quick",true);
        long id=(Long)scenes.save(null,body,false).get("id");
        assertEquals(true,scenes.list().stream().filter(s->s.get("id").equals(id)).findFirst().orElseThrow().get("quick"));
        body.put("quick",false);
        body.put("actions",List.of(Map.of("deviceId",5,"capability","brightness","value",80)));
        assertEquals(false,scenes.save(id,body,false).get("quick"));
        scenes.execute(id,"elder");
        assertEquals("80",care.field(db.latestCommand(5),"REQUESTED_VALUE"));
        complete();
        automation.tick();
        assertEquals("SUCCESS",scenes.history(id).getFirst().get("status"));
        scenes.save(id,Map.of("enabled",false),true);
        scenes.delete(id);
        assertEquals(3,scenes.list().size());
    }

    @Test void realTimeHeartbeatAndRecovery() {
        automation.heartbeat(List.of(5L));
        var ctx=runtime.load(true);
        long at=ctx.stamp("heartbeat:5");
        automation.checkHeartbeats(ctx,at+29999);
        assertEquals(true,care.field(db.device(5),"ONLINE"));
        automation.checkHeartbeats(ctx,at+30000);
        ctx.save();
        assertEquals(false,care.field(db.device(5),"ONLINE"));
        automation.heartbeat(List.of(5L));
        assertEquals(true,care.field(db.device(5),"ONLINE"));
    }

    @Test void elderMuteIsPersonalAndPreservesGas() {
        var admin=new TestingAuthenticationToken("child","","ROLE_CHILD");
        var elder=new TestingAuthenticationToken("elder","","ROLE_ELDER");
        environment("08:00");
        events.mute(true);
        presence(false,0,"08:00");
        environment("11:01");
        assertTrue(events.alerts(elder,"open").isEmpty());
        assertFalse(events.alerts(admin,"open").isEmpty());
        automation.sensor(16,Map.of("alarm",true),true);
        assertEquals("GAS",events.alerts(elder,"open").getFirst().get("type"));
        events.mute(false);
        assertEquals(1,events.alerts(elder,"open").size());
    }

    @Test void vacancyAndManualResume() {
        environment("10:00");
        automation.settings(Map.of("vacancyOffMinutes",5));
        presence(false,0,"10:01");
        automation.command(5,Map.of("capability","power","value",true));
        complete();
        environment("10:07");
        assertEquals(0,db.outstanding(5));
        assertEquals("true",care.field(db.latestCommand(5),"REQUESTED_VALUE"));
        environment("11:02");
        assertEquals("false",care.field(db.latestCommand(5),"REQUESTED_VALUE"));
        automation.comfort(1,Map.of("manualOverride",true,"minutes",15),true);
        automation.sample(3,Map.of("temperature",29,"humidity",80));
        assertEquals(0,db.outstanding(1));
        automation.comfort(1,Map.of("manualOverride",false),true);
        assertEquals("COOL",climate.advise(1).get("action"));
        assertEquals(3,db.outstanding(1));
    }

    @Test void overnightOfflineAlertIsRecordedButSilent() {
        environment("23:00");
        var admin=new TestingAuthenticationToken("child","","ROLE_CHILD");
        automation.online(2,false);
        assertTrue(events.alerts(admin,"open").stream().noneMatch(a->"DEVICE_OFFLINE".equals(a.get("type"))));
        assertTrue(events.alerts(admin,"all").stream().anyMatch(a->"DEVICE_OFFLINE".equals(a.get("type"))));
    }

    @Test void alertDedupAndAccountIsolation() {
        environment("12:00");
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
