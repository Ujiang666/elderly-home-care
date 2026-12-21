package com.elderlyhomecare.backend;

import jakarta.servlet.ServletContext;
import jakarta.websocket.*;
import jakarta.websocket.server.*;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

// Only broadcast invalidations. Protected details are retrieved through authenticated REST calls.
@Component
public class StateUpdates extends Endpoint {
    private final Set<Session> clients=ConcurrentHashMap.newKeySet();
    private final ServletContext context;

    public StateUpdates(ServletContext context) { this.context=context; }

    @EventListener(ApplicationReadyEvent.class)
    public void register() throws DeploymentException {
        var server=(ServerContainer)context.getAttribute(ServerContainer.class.getName());
        if(server==null) return; // Mock servlet context
        server.addEndpoint(ServerEndpointConfig.Builder.create(StateUpdates.class,"/api/live")
            .configurator(new ServerEndpointConfig.Configurator() {
                @Override public boolean checkOrigin(String origin) {
                    return "http://localhost:5173".equals(origin) || "http://127.0.0.1:5173".equals(origin);
                }
                @Override public <T> T getEndpointInstance(Class<T> type) { return type.cast(StateUpdates.this); }
            }).build());
    }

    @Override public void onOpen(Session session,EndpointConfig config) {
        session.getAsyncRemote().setSendTimeout(2000);
        clients.add(session);
    }
    @Override public void onClose(Session session,CloseReason reason) { clients.remove(session); }
    @Override public void onError(Session session,Throwable error) { clients.remove(session); }

    public void changed() {
        if(clients.isEmpty()) return;
        if(!TransactionSynchronizationManager.isSynchronizationActive()) { publish(); return; }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { publish(); }
        });
    }

    private synchronized void publish() {
        for(var session:clients) {
            try {
                session.getAsyncRemote().sendText("refresh",result->{
                    if(!result.isOK()) clients.remove(session);
                });
            } catch(IllegalStateException closed) { clients.remove(session); }
        }
    }
}
