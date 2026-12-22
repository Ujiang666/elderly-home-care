package com.elderlyhomecare.backend;

import java.util.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
class HabitController {
    private final Habits habits;
    HabitController(Habits habits) { this.habits=habits; }

    @GetMapping("/habits")
    public List<Habits.Suggestion> list() { return habits.list(); }

    @PostMapping("/habits/{id}")
    public List<Habits.Suggestion> decide(@PathVariable long id,@RequestBody Map<String,Object> body) {
        return habits.decide(id,body);
    }

    @PostMapping("/simulator/habits")
    public Map<String,Object> simulate(@RequestBody Map<String,Object> body) {
        return habits.simulate(body);
    }
}
