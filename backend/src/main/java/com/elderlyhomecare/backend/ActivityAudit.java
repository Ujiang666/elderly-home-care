package com.elderlyhomecare.backend;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.Map;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class ActivityAudit implements WebMvcConfigurer {
    private final Store db;
    public ActivityAudit(Store db){this.db=db;}
    @Override public void addInterceptors(InterceptorRegistry registry){
        registry.addInterceptor(new HandlerInterceptor(){
            @Override public void afterCompletion(HttpServletRequest request,HttpServletResponse response,Object handler,Exception ex){
                String method=request.getMethod();
                if(!method.equals("POST")&&!method.equals("PUT")&&!method.equals("DELETE"))return;
                String actor=request.getUserPrincipal()==null?"anonymous":request.getUserPrincipal().getName();
                String path=request.getRequestURI();
                if(path.length()>300)path=path.substring(0,300);
                db.addActivity(Map.of("actor",actor,"method",method,"path",path,"status",response.getStatus()));
            }
        }).addPathPatterns("/api/**");
    }
}
