// Run after npm run build. Both the database and web server are local and temporary.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const db = await PGlite.create();
const pgPort = 54339;
const base = "http://127.0.0.1:3129";
const dbUrl = "postgresql://postgres:postgres@127.0.0.1:" + pgPort + "/postgres";
let server, app;
try {
  for (const dir of (await readdir("prisma/migrations", { withFileTypes: true })).filter(d => d.isDirectory()).sort((a,b) => a.name.localeCompare(b.name))) {
    await db.exec(await readFile("prisma/migrations/" + dir.name + "/migration.sql", "utf8"));
  }
  await db.exec(`
    INSERT INTO admin(id,"loginId",name,"passwordHash","updatedAt") VALUES('a','test','Guru','unused',now());
    INSERT INTO parents(id,"parentCode",name,"updatedAt") VALUES('p','test','Penjaga',now());
    INSERT INTO students(id,"studentCode","fullName",school,"yearForm","guardianName","registrationDate","updatedAt")
      VALUES('s','s','Murid Ujian','Sekolah','1','Penjaga',current_date,now());
    INSERT INTO subjects(id,name) VALUES('math','Matematik'),('bi','BI');
    INSERT INTO student_subjects VALUES('s','math');
    INSERT INTO tuition_sessions(id,date,"startTime","endTime",title,status) VALUES
      ('t','2026-12-05','09:00','10:30','A','SCHEDULED'),('u','2026-12-05','10:00','11:00','B','EXTRA'),
      ('v','2026-12-05','11:00','12:00','C','CANCELLED'),('w','2026-12-05','12:00','13:00','BI','SCHEDULED');
    INSERT INTO tuition_session_subjects VALUES('t','math'),('w','bi');
    INSERT INTO attendance(id,"studentId",date,status,"recordedById","updatedAt") VALUES
      ('att','s','2026-12-05','PRESENT','a',now()),('weekday','s','2026-12-07','PRESENT','a',now());
  `);
  const records = (await db.query('SELECT "feeMinutes","feeClasses" FROM attendance ORDER BY date')).rows;
  assert.deepEqual(records[0], {feeMinutes:120,feeClasses:2});
  assert.equal(records[1].feeMinutes,null);
  await db.exec('UPDATE tuition_sessions SET "endTime"=\'17:00\' WHERE id=\'u\'; UPDATE attendance SET note=\'semak\' WHERE id=\'att\'');
  assert.equal((await db.query('SELECT "feeMinutes" FROM attendance WHERE id=\'att\'')).rows[0].feeMinutes,120);
  // A Kelas Ganti may be on a weekday: attendance there is charged by its hours (Mon 7 Dec, 1.5 h).
  await db.exec(`
    INSERT INTO tuition_sessions(id,date,"startTime","endTime",title,status) VALUES ('g','2026-12-07','09:00','10:30','Ganti','REPLACEMENT');
    INSERT INTO tuition_session_subjects VALUES('g','math');
    UPDATE attendance SET status='ABSENT' WHERE id='weekday';
    UPDATE attendance SET status='PRESENT' WHERE id='weekday';
  `);
  assert.equal((await db.query('SELECT "feeMinutes" FROM attendance WHERE id=\'weekday\'')).rows[0].feeMinutes, 90);
  await db.exec("UPDATE attendance SET status='ABSENT' WHERE id='weekday'; DELETE FROM tuition_sessions WHERE id='g'");
  const admin = randomUUID(), parent = randomUUID();
  for (const [role, token, column, id] of [["ADMIN",admin,"adminId","a"],["PARENT",parent,"parentId","p"]]) {
    await db.query(`INSERT INTO sessions(id,"tokenHash",role,"${column}","expiresAt") VALUES ($1,$2,$3,$4,now()+interval '1 day')`, [role,createHash("sha256").update(token).digest("hex"),role,id]);
  }

  server = new PGLiteSocketServer({ db, port: pgPort, host:"127.0.0.1", maxConnections:16 });
  await server.start();
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","3129"], {
    env:{...process.env,DB_DRIVER:"pg",DATABASE_URL:dbUrl,DIRECT_URL:dbUrl}, stdio:["ignore","pipe","pipe"], windowsHide:true
  });
  let log = "";
  app.stdout.on("data", d => {log += d;});
  app.stderr.on("data", d => {log += d;});
  for (let i=0; !log.includes("Ready") && !log.includes("Local:"); i++) {
    if (app.exitCode !== null || i>100) throw Error("Test server failed to start");
    await delay(100);
  }
  const get = (path, token) => fetch(base+path, { headers:token ? {cookie:"mht_session="+token} : {}, redirect:"manual" });
  const feePage = async () => (await (await get("/admin/yuran?bulan=2026-12",admin)).text()).replaceAll("<!-- -->","");
  assert.match(await feePage(),/RM20/);
  await db.exec("INSERT INTO fee_days VALUES('s','2026-12-05',1,1.5,NULL)");
  assert.match(await feePage(),/RM15/);
  await db.exec("UPDATE fee_days SET amount=12.75");
  assert.match(await feePage(),/RM12.75/);
  await db.exec(`INSERT INTO fee_payments(id,"studentId",month,status,"updatedById","updatedAt") VALUES('pay','s','2026-12','EXEMPT','a',now())`);
  const exempt = (await feePage()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,"");
  assert.match(exempt,/Terkecuali Yuran/);
  assert.match(exempt,/RM0/);
  assert.doesNotMatch(exempt,/RM12.75/);
  const materialPage = await (await get("/admin/bahan-pdp",admin)).text();
  assert.match(materialPage,/Tambah bahagian subjek/);
  // Submit the real, progressively enhanced create-section form.
  const form = materialPage.match(/<form\b[^>]*>[\s\S]*?Tambah bahagian subjek[\s\S]*?<\/form>/g)?.[0]?.split("<form").at(-1);
  assert.ok(form);
  function actionFields(form) {
  const fields = new FormData();
  for (const match of form.matchAll(/<input[^>]*>/g)) {
    const name = match[0].match(/name="([^"]+)"/)?.[1];
    if (name?.startsWith("$ACTION")) fields.append(name,(match[0].match(/value="([^"]*)"/)?.[1]??"").replaceAll("&quot;",'"').replaceAll("&amp;","&"));
  }
  return fields;
  }
  const fields = actionFields(form);
  fields.set("subjectId","math");
  await fetch(base+"/admin/bahan-pdp",{method:"POST",body:fields,headers:{origin:base,cookie:"mht_session="+admin}});
  assert.equal((await db.query("SELECT count(*)::int AS n FROM pdp_sections")).rows[0].n,1);
  const bytes = Buffer.from("%PDF-1.7\nfixture\n%%EOF");
  for (const kind of ["RPH","NOTA"]) {
    const page = await (await get("/admin/bahan-pdp",admin)).text();
    const upload = [...page.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/g)].find(m => m[0].includes('name="file"'));
    assert.ok(upload);
    const data = actionFields(upload[0]);
    data.set("title","Dokumen ujian");
    data.set("kind",kind);
    data.set("file",new Blob([bytes],{type:"application/pdf"}),"ujian.pdf");
    await fetch(base+"/admin/bahan-pdp",{method:"POST",body:data,headers:{origin:base,cookie:"mht_session="+admin}});
    const saved = await db.query("SELECT id FROM pdp_materials WHERE kind=$1",[kind]);
    assert.equal(saved.rows.length,1);
    const path = "/admin/bahan-pdp/"+saved.rows[0].id;
    const pdf = await get(path,admin);
    assert.equal(pdf.headers.get("content-type"),"application/pdf");
    assert.deepEqual(Buffer.from(await pdf.arrayBuffer()),bytes);
    for (const role of [null,parent]) assert.ok((await get(path,role)).status >= 300);
  }
  console.log("PASS: migrations, weekend attendance, session overlap, snapshot, hours, manual fees, exemption, subject creation, document storage/download and restricted access.");
} finally {
  if (app && app.exitCode === null) {
    const stopped = new Promise(resolve=>app.once("exit",resolve));
    app.kill();
    await stopped;
  }
  if (server) await server.stop();
  await db.close();
}
