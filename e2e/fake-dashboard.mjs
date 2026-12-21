// A stand-in for the BD Sea Food sales dashboard: login, customer search, debtors CSV, statement PDF.
import http from "node:http";
const port = Number(process.argv[2] || 8999);
const authed = (req) => (req.headers.cookie || "").includes("session=ok");
http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/login" && req.method === "POST") { res.writeHead(303, { "Set-Cookie": "session=ok; Path=/", Location: "/" }); return res.end(); }
  if (!authed(req)) { res.writeHead(303, { Location: "/login" }); return res.end(); }
  if (u.pathname === "/exports/customers.csv") {
    res.writeHead(200, { "Content-Type": "text/csv" });
    return res.end('\uFEFFsage_account_ref,name,phone,email,past_due_before_unmatched_payments,overdue,oldest_overdue_days,last_purchase\r\nROYAN2,"Royal Spice, Indian",0871112622,royal@example.com,0,"20,104.50",62,2026-12-01\r\nA1ASIAN,A1 Asian Foods,0871112221,,0,950.00,95,2026-11-20\r\nZERO,Paid Up,,,0,0,,\r\n');
  }
  if (u.pathname === "/invoices/customers") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify([{ account_ref: "ROYAN2", name: "Royal Spice, Indian", phone: "0871112622" }]));
  }
  if (/^\/statements\/[^/]+\/pdf$/.test(u.pathname)) {
    res.writeHead(200, { "Content-Type": "application/pdf" });
    return res.end("%PDF-1.4\n% fake statement\n%%EOF\n");
  }
  res.writeHead(404, { "Content-Type": "application/json" }); res.end('{"detail":"not found"}');
}).listen(port, "127.0.0.1", () => console.log("fake dashboard on " + port));
