package com.elderlyhomecare.backend;

import java.awt.geom.*;
import java.util.List;
import java.util.Map;

public final class LayoutValidator {
    private LayoutValidator(){}

    private static Path2D.Double outline(Object data,long w,long h) {
        if(!(data instanceof List<?> points)||points.size()<3||points.size()>100)
            throw new IllegalArgumentException("房间轮廓需有 3 到 100 个顶点");
        var p=new Path2D.Double();
        var sides=new java.util.ArrayList<Line2D>();
        for(Object vertex:points){
            if(!(vertex instanceof List<?> v)||v.size()!=2)throw new IllegalArgumentException("顶点格式错误");
            long x=whole(v.get(0),"x"),y=whole(v.get(1),"y");
            if(x<0||x>w||y<0||y>h)throw new IllegalArgumentException("顶点越界");
            if(p.getCurrentPoint()==null)p.moveTo(x,y);
            else {sides.add(new Line2D.Double(p.getCurrentPoint(),new Point2D.Double(x,y)));p.lineTo(x,y);}
        }
        sides.add(new Line2D.Double(p.getCurrentPoint(),sides.getFirst().getP1()));
        p.closePath();
        if(new Area(p).isEmpty())throw new IllegalArgumentException("房间面积为空");
        for(int i=0;i<sides.size();i++){
            var a=sides.get(i);
            if(a.getP1().equals(a.getP2()))throw new IllegalArgumentException("顶点重复");
            for(int j=i+1;j<sides.size();j++){
                var b=sides.get(j);
                if(j==i+1||i==0&&j==sides.size()-1)continue;
                if(a.intersectsLine(b))throw new IllegalArgumentException("墙体不能交叉");
            }
        }
        return p;
    }

    static void checkItem(Map<String,Object> layout,Map<String,Object> row){
        if(layout.get("polygon")==null)return;
        var box=new Rectangle2D.Double(whole(row.get("x"),"x"),whole(row.get("y"),"y"),
            whole(row.get("width"),"width"),whole(row.get("height"),"height"));
        var rotate=AffineTransform.getRotateInstance(Math.toRadians(whole(row.getOrDefault("rotation",0),"rotation")),box.getCenterX(),box.getCenterY());
        var area=new Area(rotate.createTransformedShape(box));
        area.subtract(new Area(outline(layout.get("polygon"),10000,10000)));
        if(!area.isEmpty())throw new IllegalArgumentException("物品超出房间轮廓");
    }

    public static void validate(Map<String,Object> layout,long roomId,long width,long height) {
        if(layout.get("polygon")!=null)outline(layout.get("polygon"),width,height);
        if(layout.containsKey("roomId")&&whole(layout.get("roomId"),"roomId")!=roomId)
            throw new IllegalArgumentException("布局的 roomId 与当前房间不一致");
        if(layout.containsKey("canvas")) {
            if(!(layout.get("canvas") instanceof Map<?,?> canvas)
                ||whole(canvas.get("width"),"canvas.width")!=width
                ||whole(canvas.get("height"),"canvas.height")!=height)
                throw new IllegalArgumentException("布局画布尺寸与房间不一致");
        }
        for(String group:List.of("walls","doors","windows")) {
            if(!(layout.get(group) instanceof List<?> elements)) throw new IllegalArgumentException(group+" 必须是数组");
            if(elements.size()>1000) throw new IllegalArgumentException(group+" 最多1000项");
            for(int i=0;i<elements.size();i++) {
                if(!(elements.get(i) instanceof Map<?,?> shape)) throw new IllegalArgumentException(group+" 第"+(i+1)+"项必须是对象");
                String at=group+" 第"+(i+1)+"项";
                if(group.equals("walls")) {
                    long x1=coordinate(shape,"x1",width,at),y1=coordinate(shape,"y1",height,at);
                    long x2=coordinate(shape,"x2",width,at),y2=coordinate(shape,"y2",height,at);
                    if(x1==x2&&y1==y2)throw new IllegalArgumentException(at+"墙体长度必须大于0");
                } else {
                    long x=coordinate(shape,"x",width,at),y=coordinate(shape,"y",height,at);
                    long w=whole(shape.get("width"),at+" width"),h=whole(shape.get("height"),at+" height");
                    if(w<=0||h<=0||w>width-x||h>height-y)throw new IllegalArgumentException(at+"尺寸超出画布");
                }
            }
        }
    }
    private static long coordinate(Map<?,?> shape,String field,long max,String at) {
        long value=whole(shape.get(field),at+" "+field);
        if(value<0||value>max)throw new IllegalArgumentException(at+" "+field+" 超出画布");
        return value;
    }
    private static long whole(Object value,String field) {
        if(!(value instanceof Number number)||!Double.isFinite(number.doubleValue())||number.doubleValue()!=Math.rint(number.doubleValue()))
            throw new IllegalArgumentException(field+" 必须是整数");
        return number.longValue();
    }
}
