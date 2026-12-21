package com.elderlyhomecare.backend;

import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest(properties="spring.datasource.url=jdbc:h2:mem:housebatch;DB_CLOSE_DELAY=-1;MODE=MySQL")
class HouseLayoutsTest {
    @Autowired HouseLayouts api;
    @Autowired CareService care;
    @Autowired Store db;

    @Test void atomicSaveAndConflict(){
        var s=api.snapshot();
        var edits=new ArrayList<HouseLayouts.RoomEdit>();
        for(var r:s.rooms()){
            long id=care.number(r.get("id"),"id");
            var l=care.decode(r.get("layoutJson").toString());
            l.put("layoutVersion",care.number(l.getOrDefault("layoutVersion",0),"layoutVersion")+1);
            edits.add(new HouseLayouts.RoomEdit(id,"",0,0,l,s.furniture().stream().filter(f->care.number(f.get("roomId"),"roomId")==id).toList()));
        }
        var layout=Map.<String,Object>of("layoutVersion",1,"walls",List.of(),"doors",List.of(),"windows",List.of());
        edits.add(new HouseLayouts.RoomEdit(null,"测试房间",200,200,layout,List.of()));
        var edit=new HouseLayouts.Edit(s.revision(),edits);
        edits.add(null);
        assertThrows(IllegalArgumentException.class,()->api.save(edit));
        assertEquals(s.revision(),api.snapshot().revision());
        edits.removeLast();
        api.save(edit);
        assertEquals(s.rooms().size()+1,api.snapshot().rooms().size());
        assertThrows(ApiException.class,()->api.save(edit));
    }

    @Test void concave(){
        var layout=Map.<String,Object>of("polygon",List.of(List.of(0,0),List.of(200,0),List.of(200,100),List.of(100,100),List.of(100,200),List.of(0,200)));
        LayoutValidator.checkItem(layout,Map.of("x",0,"y",0,"width",100,"height",200));
        assertThrows(IllegalArgumentException.class,()->LayoutValidator.checkItem(layout,Map.of("x",90,"y",90,"width",20,"height",20)));
    }

    @Test void template(){
        var body=new HashMap<String,Object>(Map.of("code","DESKTEST","name","测试桌","category","家具","defaultWidth",30,"defaultHeight",40));
        body.put("sketch","invalid");
        assertThrows(IllegalArgumentException.class,()->care.addFurnitureType(body));
        body.put("sketch","data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
        var template=care.output(care.addFurnitureType(body));
        assertEquals(body.get("sketch"),template.get("sketch"));
        var item=care.addItem(Map.of("roomId",api.snapshot().rooms().getFirst().get("id"),"name","测试桌","type","DESKTEST","x",0,"y",0));
        assertThrows(ApiException.class,()->care.removeTemplate("DESKTEST"));
        db.deleteItem(care.number(care.field(item,"ID"),"id"));
        care.removeTemplate("DESKTEST");
        assertThrows(RuntimeException.class,()->care.removeTemplate("BED"));
    }
}
