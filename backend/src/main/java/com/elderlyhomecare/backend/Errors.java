package com.elderlyhomecare.backend;

import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.web.bind.annotation.*;

@RestControllerAdvice
public class Errors {
    @ExceptionHandler(ApiException.class)
    ResponseEntity<Map<String,Object>> api(ApiException e) {
        return ResponseEntity.status(e.status).body(Map.of("error",e.getMessage(),"status",e.status.value()));
    }
    @ExceptionHandler(IllegalArgumentException.class)
    ResponseEntity<Map<String,Object>> bad(IllegalArgumentException e) {
        return ResponseEntity.badRequest().body(Map.of("error",e.getMessage(),"status",400));
    }
    @ExceptionHandler(DataIntegrityViolationException.class)
    ResponseEntity<Map<String,Object>> duplicate(DataIntegrityViolationException e) {
        return ResponseEntity.status(409).body(Map.of("error","数据重复或违反关联约束","status",409));
    }
}
