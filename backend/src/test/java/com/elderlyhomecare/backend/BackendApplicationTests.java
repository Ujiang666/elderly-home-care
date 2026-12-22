package com.elderlyhomecare.backend;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest(properties="spring.datasource.url=jdbc:h2:mem:context_tests;DB_CLOSE_DELAY=-1;MODE=MySQL")
class BackendApplicationTests {

    @Test
    void demoHome(@org.springframework.beans.factory.annotation.Autowired Store store,
                  @org.springframework.beans.factory.annotation.Autowired CareService care) {
        var rooms=care.outputList(store.rooms());
        org.junit.jupiter.api.Assertions.assertEquals(7,rooms.size());
        long area=0;
        for(var r:rooms) {
            long id=care.number(r.get("id"),"id"),w=care.number(r.get("width"),"width"),h=care.number(r.get("height"),"height");
            org.junit.jupiter.api.Assertions.assertTrue(care.outputList(store.roomDevices(id)).stream().anyMatch(d->"PRESENCE".equals(d.get("type"))));
            area+=w*h;
            if("卫浴".equals(r.get("name"))) org.junit.jupiter.api.Assertions.assertEquals(1L,
                care.outputList(store.furniture(id)).stream().filter(i->"TOILET".equals(i.get("type")) && i.get("deviceId")==null).count());
            LayoutValidator.validate(care.decode(store.layout(id)),id,w,h);
            for(var d:care.outputList(store.roomDevices(id))) {
                org.junit.jupiter.api.Assertions.assertEquals(1,store.deviceLinks(care.number(d.get("id"),"id")));
                if("GAS_ALARM".equals(d.get("type"))) org.junit.jupiter.api.Assertions.assertEquals("厨房",r.get("name"));
                if("走廊小夜灯".equals(d.get("name"))) org.junit.jupiter.api.Assertions.assertEquals("走廊",r.get("name"));
            }
        }
        org.junit.jupiter.api.Assertions.assertEquals(620000,area);
    }

}
