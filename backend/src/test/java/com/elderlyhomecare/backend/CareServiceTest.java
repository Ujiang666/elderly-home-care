package com.elderlyhomecare.backend;

import static org.junit.jupiter.api.Assertions.*;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@Transactional
class CareServiceTest {
    @Autowired Store db;
    @Autowired CareService service;

    @Test void commandOnlyChangesStateAfterSimulatorReport() {
        assertEquals(13,db.devices().size());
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
        @SuppressWarnings("unchecked") Map<String,Object> advice=(Map<String,Object>)service.temperatureAdvice(ra).get("input");
        assertEquals(24.0,((Number)advice.get("temperature")).doubleValue());
        assertEquals("SPRING",advice.get("season"));
        assertEquals(false,advice.get("manualOverride"));
    }

}
