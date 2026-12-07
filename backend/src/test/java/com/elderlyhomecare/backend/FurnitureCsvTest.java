package com.elderlyhomecare.backend;

import static org.junit.jupiter.api.Assertions.*;
import java.util.Map;
import org.junit.jupiter.api.Test;

class FurnitureCsvTest {
    @Test void quotedCommaAndNewlineSurviveRoundTrip(){
        String csv=FurnitureCsv.export(java.util.List.of(Map.of("type","TABLE","name","餐桌,\n双人","x",10,"y",20,"width",100,"height",80,"rotation",0)));
        var rows=FurnitureCsv.parse(csv);
        assertEquals(1,rows.size());
        assertEquals("餐桌,\n双人",rows.get(0).get("name"));
        assertEquals("10",rows.get(0).get("x"));
    }
}
