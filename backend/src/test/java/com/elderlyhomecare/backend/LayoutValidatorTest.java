package com.elderlyhomecare.backend;

import static org.junit.jupiter.api.Assertions.*;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class LayoutValidatorTest {
    @Test void acceptsCoordinatesInsideCanvas(){
        LayoutValidator.validate(Map.of("roomId",1,"canvas",Map.of("width",800,"height",600),
            "walls",List.of(Map.of("x1",0,"y1",0,"x2",800,"y2",0)),
            "doors",List.of(Map.of("x",20,"y",0,"width",90,"height",20)),
            "windows",List.of()),1,800,600);
    }
    @Test void rejectsOutOfBoundsAndWrongRoom(){
        assertThrows(IllegalArgumentException.class,()->LayoutValidator.validate(Map.of(
            "walls",List.of(Map.of("x1",0,"y1",0,"x2",801,"y2",0)),"doors",List.of(),"windows",List.of()),1,800,600));
        assertThrows(IllegalArgumentException.class,()->LayoutValidator.validate(Map.of(
            "roomId",2,"walls",List.of(),"doors",List.of(),"windows",List.of()),1,800,600));
    }
}
