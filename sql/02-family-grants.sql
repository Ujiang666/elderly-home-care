-- Existing local installation only. Reserve the ehchome prefix for this application.
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON `ehchome%`.* TO 'ehc'@'localhost';
