import { DatabaseSync } from "node:sqlite";
const d = new DatabaseSync(process.argv[2]);
d.exec(`
CREATE TABLE planning_routes (id INTEGER PRIMARY KEY, name TEXT, weekday INTEGER, active INTEGER, market TEXT);
CREATE TABLE planning_customer_day_routes (account_ref TEXT, weekday INTEGER, route_id INTEGER, stop INTEGER);
CREATE TABLE customers (id INTEGER PRIMARY KEY, sage_account_ref TEXT, name TEXT, phone TEXT);
INSERT INTO planning_routes VALUES (1,'Dublin Monday',0,1,'local'),(2,'Carlow Tuesday',1,1,'local');
INSERT INTO planning_customer_day_routes VALUES ('A1ASIAN',1,2,2),('ROYAN2',1,2,1),('NABAEXP',0,1,1);
INSERT INTO customers(sage_account_ref,name,phone) VALUES ('A1ASIAN','A1 Asian Foods','0871112221'),('ROYAN2','Royal Spice','0871112622'),('NABAEXP','Fultoli Express','0871112021');`);
d.close();
