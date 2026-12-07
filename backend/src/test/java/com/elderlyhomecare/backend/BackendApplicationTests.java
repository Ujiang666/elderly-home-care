package com.elderlyhomecare.backend;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest(properties="spring.datasource.url=jdbc:h2:mem:context_tests;DB_CLOSE_DELAY=-1;MODE=MySQL")
class BackendApplicationTests {

    @Test
    void contextLoads() {
    }

}
