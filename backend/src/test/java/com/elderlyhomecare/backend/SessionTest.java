package com.elderlyhomecare.backend;

import static org.junit.jupiter.api.Assertions.*;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT, properties={
    "spring.datasource.url=jdbc:h2:mem:session_tests;DB_CLOSE_DELAY=-1;MODE=MySQL",
    "app.auth.child-password=session-test-child", "app.auth.elder-password=session-test-elder"})
class SessionTest {
    @LocalServerPort int port;

    @Test void automationRoutesEnforceRoles() throws Exception {
        var client=HttpClient.newHttpClient();
        for(String role:new String[]{"elder","child"}) {
            String token=Base64.getEncoder().encodeToString((role+":session-test-"+role).getBytes(StandardCharsets.UTF_8));
            var root=URI.create("http://localhost:"+port+"/api/");
            var request=HttpRequest.newBuilder().header("Authorization","Basic "+token)
                .header("Content-Type","application/json");
            var handler=HttpResponse.BodyHandlers.discarding();
            assertEquals(200,client.send(request.uri(root.resolve("scenes")).GET().build(),handler).statusCode());
            assertEquals(403,client.send(request.uri(root.resolve("sensors/14/presence"))
                .POST(HttpRequest.BodyPublishers.ofString("{}")).build(),handler).statusCode());
            int expected=role.equals("child")?200:403;
            assertEquals(expected,client.send(request.uri(root.resolve("care-settings"))
                .PUT(HttpRequest.BodyPublishers.ofString("{\"humidityHigh\":70}")).build(),handler).statusCode());
            assertEquals(expected,client.send(request.uri(root.resolve("scenes/1/enabled"))
                .PUT(HttpRequest.BodyPublishers.ofString("{\"enabled\":true}")).build(),handler).statusCode());
        }
    }

    @Test void loginSurvivesRefreshAndLogoutInvalidatesSession() throws Exception {
        for (String role : new String[]{"child","elder"}) {
            var cookies = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
            var client = HttpClient.newBuilder().cookieHandler(cookies).build();
            var uri = URI.create("http://localhost:" + port + "/api/session");
            var credentials = Base64.getEncoder().encodeToString((role + ":session-test-" + role).getBytes(StandardCharsets.UTF_8));
            var login = HttpRequest.newBuilder(uri).header("Authorization","Basic " + credentials)
                    .header("X-Requested-With","XMLHttpRequest").POST(HttpRequest.BodyPublishers.noBody()).build();
            var body = HttpResponse.BodyHandlers.ofString();
            assertEquals(200,client.send(login,body).statusCode());
            var refresh = HttpRequest.newBuilder(uri).GET().build();
            var restored = client.send(refresh,body);
            assertEquals(200,restored.statusCode());
            assertTrue(restored.body().contains(role));
            assertEquals(200,client.send(HttpRequest.newBuilder(uri).header("X-Requested-With","XMLHttpRequest").DELETE().build(),body).statusCode());
            assertEquals(401,client.send(refresh,body).statusCode());
        }
    }
}
