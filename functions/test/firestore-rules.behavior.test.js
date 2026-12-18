const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const {
  doc,
  collection,
  deleteDoc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  query,
  where,
} = require("firebase/firestore");

const projectId = "demo-tudojang";
let environment;

test.before(async () => {
  environment = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: "127.0.0.1",
      port: 8080,
      rules: fs.readFileSync(
        path.resolve(__dirname, "..", "..", "firestore.rules"),
        "utf8"
      ),
    },
  });
});

test.beforeEach(async () => {
  await environment.clearFirestore();
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "usuarios", "user-1"), {
      tenantId: "tenant-1",
      email: "gengepardo@gmail.com",
      rol: "Admin",
    });
    await setDoc(doc(context.firestore(), "usuarios", "user-2"), {
      tenantId: "tenant-2",
      email: "otro@test.com",
      rol: "Admin",
    });
    await setDoc(doc(context.firestore(), "tenants", "tenant-1"), {
      tenantId: "tenant-1",
      slug: "tudojang",
      nombreClub: "Tudojang",
    });
    await setDoc(doc(context.firestore(), "tickets_soporte", "ticket-1"), {
      userId: "user-1",
      tenantId: "tenant-1",
      category: "estudiantes",
      summary: "Resumen mínimo",
      source: "local",
      status: "open",
    });
  });
});

test.after(async () => {
  await environment.cleanup();
});

const client = (uid, tenantId, rol, extraClaims = {}) =>
  environment.authenticatedContext(uid, { tenantId, rol, ...extraClaims }).firestore();

test("authenticated user can read own profile and admin can read team profiles", async () => {
  const adminDb = client("user-1", "tenant-1", "Admin");
  const ownSnapshot = await assertSucceeds(
    getDoc(doc(adminDb, "usuarios", "user-1"))
  );
  assert.equal(ownSnapshot.data().email, "gengepardo@gmail.com");

  await assertSucceeds(
    getDoc(doc(adminDb, "usuarios", "user-2"))
  );
});

test("student cannot read another user profile", async () => {
  await assertFails(
    getDoc(doc(client("est-1", "tenant-1", "Estudiante"), "usuarios", "user-1"))
  );
});

// ERR-0011: "usuarios" ahora exige que el `list` venga filtrado por tenantId (ver
// firestore.rules, match /usuarios/{uid}, allow list) -- un `collection(db,'usuarios')`
// SIN where es rechazado en cuanto la coleccion tenga datos de otro tenant (como aca,
// beforeEach siembra user-1/tenant-1 y user-2/tenant-2), por eso el query real
// (usuariosApi.ts::obtenerUsuarios) ahora SIEMPRE agrega where('tenantId', '==', ...).
test("admin can list legacy root collections needed by DataContext startup", async () => {
  const db = client("user-1", "tenant-1", "Admin");

  await assertSucceeds(getDocs(query(collection(db, "usuarios"), where("tenantId", "==", "tenant-1"))));
  await assertSucceeds(getDocs(collection(db, "sedes")));
  await assertSucceeds(getDocs(query(collection(db, "estudiantes"), where("tenantId", "==", "tenant-1"))));
  await assertSucceeds(getDocs(query(collection(db, "programas"), where("tenantId", "==", "tenant-1"))));
});

test("student cannot list legacy admin collections", async () => {
  const db = client("est-1", "tenant-1", "Estudiante");

  await assertFails(getDocs(collection(db, "usuarios")));
  await assertFails(getDocs(collection(db, "estudiantes")));
});

// Fix 2026-07-18 (bug real, mismo patron ya resuelto para sedes): el limite del plan de
// estudiantes (`tenant.limiteEstudiantes`) solo se validaba en el boton de la UI, nunca en
// firestore.rules -- un write directo (o la importacion masiva, que llama a
// agregarEstudiante en loop) creaba estudiantes sin limite. `create` ahora esta bloqueado
// sin excepcion; solo la Cloud Function `crearEstudiante` puede dar de alta.
test("admin cannot create a student directly (client write) -- must go through crearEstudiante Cloud Function", async () => {
  const db = client("user-1", "tenant-1", "Admin");

  await assertFails(
    setDoc(doc(db, "estudiantes", "est-directo"), {
      tenantId: "tenant-1",
      nombres: "Intento",
      apellidos: "Directo",
    })
  );
});

// update/delete de estudiantes NO cambian con este fix (a diferencia de sedes, que bloquea
// las tres operaciones): siguen gateados por isInstructor(), sin pasar por Cloud Function.
test("admin can still update and delete an existing student directly (unchanged by this fix)", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "estudiantes", "est-existente"), {
      tenantId: "tenant-1",
      nombres: "Ya Existe",
    });
  });

  const db = client("user-1", "tenant-1", "Admin");

  await assertSucceeds(
    updateDoc(doc(db, "estudiantes", "est-existente"), { nombres: "Actualizado" })
  );
  await assertSucceeds(deleteDoc(doc(db, "estudiantes", "est-existente")));
});

test("ticket owner in the same tenant can read the ticket", async () => {
  const snapshot = await assertSucceeds(
    getDoc(doc(client("user-1", "tenant-1", "Admin"), "tickets_soporte", "ticket-1"))
  );
  assert.equal(snapshot.data().summary, "Resumen mínimo");
});

test("another tenant cannot read or infer the ticket", async () => {
  await assertFails(
    getDoc(doc(client("user-2", "tenant-2", "Admin"), "tickets_soporte", "ticket-1"))
  );
});

test("SuperAdmin can read tickets across tenants", async () => {
  const snapshot = await assertSucceeds(
    getDoc(doc(client("master-1", "master", "SuperAdmin"), "tickets_soporte", "ticket-1"))
  );
  assert.equal(snapshot.data().tenantId, "tenant-1");
});

test("ordinary clients cannot create or update tickets", async () => {
  const db = client("user-1", "tenant-1", "Admin");
  await assertFails(
    setDoc(doc(db, "tickets_soporte", "ticket-2"), {
      userId: "user-1",
      tenantId: "tenant-1",
      summary: "Intento directo",
    })
  );
  await assertFails(
    updateDoc(doc(db, "tickets_soporte", "ticket-1"), {
      status: "resolved",
    })
  );
});

test("even SuperAdmin cannot mutate tickets directly from the client", async () => {
  await assertFails(
    updateDoc(
      doc(
        client("master-1", "master", "SuperAdmin"),
        "tickets_soporte",
        "ticket-1"
      ),
      { status: "resolved" }
    )
  );
});

test("clients cannot write quota documents", async () => {
  await assertFails(
    setDoc(
      doc(
        client("user-1", "tenant-1", "Admin"),
        "asistente_cuotas",
        "user__user-1__2026-06"
      ),
      { usedMicros: 0 }
    )
  );
});

test("student can write own academic progress on real progress path", async () => {
  const db = client("est-1", "tenant-1", "Estudiante");

  await assertSucceeds(
    setDoc(
      doc(db, "tenants", "tenant-1", "progreso", "est-1", "asignaciones", "asig-1"),
      {
        tenantId: "tenant-1",
        asignacionId: "asig-1",
        paginasVistas: [1, 2],
        segundosUnicos: [],
      }
    )
  );
});

test("tutor cannot write student academic progress but can read it in same tenant", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "tenants", "tenant-1", "vinculos", "tutor@test.com_est-1"),
      {
        tenantId: "tenant-1",
        tutorEmail: "tutor@test.com",
        estudianteId: "est-1",
      }
    );
    await setDoc(
      doc(context.firestore(), "tenants", "tenant-1", "progreso", "est-1", "asignaciones", "asig-1"),
      {
        tenantId: "tenant-1",
        asignacionId: "asig-1",
        paginasVistas: [1, 2],
        segundosUnicos: [],
      }
    );
  });

  const tutorDb = client("tutor-1", "tenant-1", "Tutor", { email: "tutor@test.com" });

  const snapshot = await assertSucceeds(
    getDoc(doc(tutorDb, "tenants", "tenant-1", "progreso", "est-1", "asignaciones", "asig-1"))
  );
  assert.deepEqual(snapshot.data().paginasVistas, [1, 2]);

  await assertFails(
    setDoc(
      doc(tutorDb, "tenants", "tenant-1", "progreso", "est-1", "asignaciones", "asig-1"),
      {
        tenantId: "tenant-1",
        asignacionId: "asig-1",
        paginasVistas: [1, 2, 3],
        segundosUnicos: [],
      }
    )
  );
});

test("instructor can create academic assignment with jornadaId in their own tenant", async () => {
  const instructorDb = client("maestro-1", "tenant-1", "Editor");

  await assertSucceeds(
    setDoc(
      doc(instructorDb, "tenants", "tenant-1", "asignaciones", "asignacion-recurso-1-jornada-1"),
      {
        tenantId: "tenant-1",
        recursoId: "recurso-1",
        jornadaId: "jornada-1",
        titulo: "Material tecnico",
        destinatario: { tipo: "grupo", grupo: "Infantil" },
        uso: "estudio",
        momento: "preparacion",
        obligatoria: true,
        fechaApertura: "2026-06-27T00:00:00.000Z",
        estado: "publicada",
        creadoPorUid: "maestro-1",
        creadoEn: "2026-06-27T00:00:00.000Z",
        actualizadoEn: "2026-06-27T00:00:00.000Z",
      }
    )
  );
});

test("instructor from another tenant cannot read or write an academic assignment with jornadaId", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "tenants", "tenant-1", "asignaciones", "asignacion-recurso-1-jornada-1"),
      {
        tenantId: "tenant-1",
        recursoId: "recurso-1",
        jornadaId: "jornada-1",
        titulo: "Material tecnico",
        destinatario: { tipo: "grupo", grupo: "Infantil" },
        uso: "estudio",
        momento: "preparacion",
        obligatoria: true,
        fechaApertura: "2026-06-27T00:00:00.000Z",
        estado: "publicada",
        creadoPorUid: "maestro-1",
        creadoEn: "2026-06-27T00:00:00.000Z",
        actualizadoEn: "2026-06-27T00:00:00.000Z",
      }
    );
  });

  const otroTenantDb = client("maestro-2", "tenant-2", "Editor");

  await assertFails(
    getDoc(doc(otroTenantDb, "tenants", "tenant-1", "asignaciones", "asignacion-recurso-1-jornada-1"))
  );

  await assertFails(
    setDoc(
      doc(otroTenantDb, "tenants", "tenant-1", "asignaciones", "asignacion-recurso-2-jornada-1"),
      {
        tenantId: "tenant-1",
        recursoId: "recurso-2",
        jornadaId: "jornada-1",
        titulo: "Otro material",
        destinatario: { tipo: "grupo", grupo: "Infantil" },
        uso: "estudio",
        momento: "preparacion",
        obligatoria: true,
        fechaApertura: "2026-06-27T00:00:00.000Z",
        estado: "publicada",
        creadoPorUid: "maestro-2",
        creadoEn: "2026-06-27T00:00:00.000Z",
        actualizadoEn: "2026-06-27T00:00:00.000Z",
      }
    )
  );
});

test("instructor (Editor) can delete an academic assignment in their own tenant", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "tenants", "tenant-1", "asignaciones", "asignacion-a-eliminar"),
      {
        tenantId: "tenant-1",
        recursoId: "recurso-1",
        jornadaId: "jornada-1",
        titulo: "Material tecnico",
        destinatario: { tipo: "grupo", grupo: "Infantil" },
        uso: "estudio",
        momento: "preparacion",
        obligatoria: true,
        fechaApertura: "2026-06-27T00:00:00.000Z",
        estado: "publicada",
        creadoPorUid: "maestro-1",
        creadoEn: "2026-06-27T00:00:00.000Z",
        actualizadoEn: "2026-06-27T00:00:00.000Z",
      }
    );
  });

  const instructorDb = client("maestro-1", "tenant-1", "Editor");

  await assertSucceeds(
    deleteDoc(doc(instructorDb, "tenants", "tenant-1", "asignaciones", "asignacion-a-eliminar"))
  );
});

test("instructor (Editor) from another tenant cannot delete an academic assignment", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "tenants", "tenant-1", "asignaciones", "asignacion-protegida"),
      {
        tenantId: "tenant-1",
        recursoId: "recurso-1",
        jornadaId: "jornada-1",
        titulo: "Material tecnico",
        destinatario: { tipo: "grupo", grupo: "Infantil" },
        uso: "estudio",
        momento: "preparacion",
        obligatoria: true,
        fechaApertura: "2026-06-27T00:00:00.000Z",
        estado: "publicada",
        creadoPorUid: "maestro-1",
        creadoEn: "2026-06-27T00:00:00.000Z",
        actualizadoEn: "2026-06-27T00:00:00.000Z",
      }
    );
  });

  const otroTenantDb = client("maestro-2", "tenant-2", "Editor");

  await assertFails(
    deleteDoc(doc(otroTenantDb, "tenants", "tenant-1", "asignaciones", "asignacion-protegida"))
  );
});

// Regla canonica de roles (CIERRE CENTRO DE ESTUDIOS.md 14.9): desde 2026-07-09
// SI existe un rol 'Maestro' separado en RolUsuario (quien ensena y asigna clases).
// A nivel rules, Maestro entra a isInstructor() con las mismas capacidades operativas
// que Editor (cuya capacidad docente queda como legacy). Tutor = padre/acudiente,
// nunca instructor. Este test espeja el caso Editor de arriba con rol Maestro.
test("instructor (Maestro) can delete an academic assignment in their own tenant", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "tenants", "tenant-1", "asignaciones", "asignacion-maestro"),
      {
        tenantId: "tenant-1",
        recursoId: "recurso-1",
        jornadaId: "jornada-1",
        titulo: "Material tecnico",
        destinatario: { tipo: "grupo", grupo: "Infantil" },
        uso: "estudio",
        momento: "preparacion",
        obligatoria: true,
        fechaApertura: "2026-06-27T00:00:00.000Z",
        estado: "publicada",
        creadoPorUid: "maestro-rol-real",
        creadoEn: "2026-06-27T00:00:00.000Z",
        actualizadoEn: "2026-06-27T00:00:00.000Z",
      }
    );
  });

  const maestroDb = client("maestro-rol-real", "tenant-1", "Maestro");

  await assertSucceeds(
    deleteDoc(doc(maestroDb, "tenants", "tenant-1", "asignaciones", "asignacion-maestro"))
  );
});

test("instructor (Maestro) from another tenant cannot delete an academic assignment", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "tenants", "tenant-1", "asignaciones", "asignacion-maestro-2"),
      {
        tenantId: "tenant-1",
        recursoId: "recurso-1",
        jornadaId: "jornada-1",
        titulo: "Material tecnico",
        destinatario: { tipo: "grupo", grupo: "Infantil" },
        uso: "estudio",
        momento: "preparacion",
        obligatoria: true,
        fechaApertura: "2026-06-27T00:00:00.000Z",
        estado: "publicada",
        creadoPorUid: "maestro-rol-real",
        creadoEn: "2026-06-27T00:00:00.000Z",
        actualizadoEn: "2026-06-27T00:00:00.000Z",
      }
    );
  });

  const maestroOtroTenantDb = client("maestro-rol-ajeno", "tenant-2", "Maestro");

  await assertFails(
    deleteDoc(doc(maestroOtroTenantDb, "tenants", "tenant-1", "asignaciones", "asignacion-maestro-2"))
  );
});

// =========================================================================
// Jornadas de instrucción — permiso "maestro asignado" (subtarea 12.2)
// El maestro asignado se identifica por resource.data.instructorId == request.auth.uid.
// (Nota 14.9: cuando se escribio esta seccion no existia un rol "Maestro" separado;
// ahora existe y entra por isInstructor(). Editor/Asistente solo pueden editar la
// jornada donde estén asignados; Admin/SuperAdmin pueden editar cualquiera del tenant.)
// =========================================================================

const JORNADA_ASIGNADA = {
  tenantId: "tenant-1",
  programaId: "programa-1",
  ejecucionProgramaId: "ejecucion-1",
  grupoId: "grupo-infantil",
  sedeId: "sede-principal",
  espacioId: "tatami-1",
  instructorId: "maestro-asignado",
  fecha: "2026-07-06",
  horaInicio: "08:00",
  horaFin: "09:00",
  estado: "confirmada",
  objetivosPlaneados: [],
  objetivosImpartidos: [],
  asistenciaRegistrada: false,
  creadoEn: "2026-07-01T00:00:00.000Z",
  actualizadoEn: "2026-07-01T00:00:00.000Z",
};

async function seedJornadaAsignada() {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "tenants", "tenant-1", "jornadas", "jornada-1"),
      JORNADA_ASIGNADA
    );
  });
}

test("assigned instructor can update their own jornada", async () => {
  await seedJornadaAsignada();

  const asignadoDb = client("maestro-asignado", "tenant-1", "Editor");

  await assertSucceeds(
    updateDoc(doc(asignadoDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "en_curso",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

test("assigned instructor can cancel their own jornada", async () => {
  await seedJornadaAsignada();

  const asignadoDb = client("maestro-asignado", "tenant-1", "Asistente");

  await assertSucceeds(
    updateDoc(doc(asignadoDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "cancelada",
      motivoCancelacion: "Feriado nacional",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

test("non-assigned instructor cannot update another instructor's jornada", async () => {
  await seedJornadaAsignada();

  const intrusoDb = client("maestro-otro", "tenant-1", "Editor");

  await assertFails(
    updateDoc(doc(intrusoDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "en_curso",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

test("non-assigned instructor cannot cancel another instructor's jornada", async () => {
  await seedJornadaAsignada();

  const intrusoDb = client("maestro-otro", "tenant-1", "Asistente");

  await assertFails(
    updateDoc(doc(intrusoDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "cancelada",
      motivoCancelacion: "Robando la clase ajena",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

test("admin can update any jornada in their tenant regardless of instructorId", async () => {
  await seedJornadaAsignada();

  const adminDb = client("user-1", "tenant-1", "Admin");

  await assertSucceeds(
    updateDoc(doc(adminDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "en_curso",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

test("student cannot update a jornada", async () => {
  await seedJornadaAsignada();

  const estudianteDb = client("est-1", "tenant-1", "Estudiante");

  await assertFails(
    updateDoc(doc(estudianteDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "en_curso",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

// 12.12 (seccion 22 del documento de mejora, caso "No se puede editar clase de otro
// tenant"): la matriz de permisos de jornadas ya tenia cobertura de maestro asignado/no
// asignado/admin/estudiante, todos dentro del MISMO tenant -- ningun test cruzaba el
// limite de tenant para `jornadas` puntualmente (si existia para `asignaciones`,
// `asistencias` e `inscripciones`, pero no para el documento de jornada en si).
test("instructor from another tenant cannot update a jornada that belongs to a different tenant", async () => {
  await seedJornadaAsignada();

  const otroTenantDb = client("maestro-otro-tenant", "tenant-2", "Editor");

  await assertFails(
    updateDoc(doc(otroTenantDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "en_curso",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

test("admin from another tenant cannot update a jornada that belongs to a different tenant", async () => {
  await seedJornadaAsignada();

  const otroTenantAdminDb = client("admin-otro-tenant", "tenant-2", "Admin");

  await assertFails(
    updateDoc(doc(otroTenantAdminDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "en_curso",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

// =========================================================================
// Extension posterior al cierre del modulo 12 (matriz de roles + iconos de la parrilla de
// Agenda, ver CIERRE CENTRO DE ESTUDIOS.md): Estudiante ahora ve Agenda en modo solo
// lectura, y Asistente/Editor pueden editar jornadas ajenas si el Admin les otorgo el flag
// `permisoEdicionAgenda` (nuevo en Usuario, tipos.ts). `client()` solo setea CUSTOM CLAIMS
// (rol/tenantId) -- `permisoEdicionAgenda` se lee del documento REAL `usuarios/{uid}` via
// `currentUser()`, asi que estos tests seedean ese documento explicitamente (a diferencia
// del resto de tests de esta seccion, que no necesitan un documento real porque rol/tenant
// ya vienen resueltos por claims).
// =========================================================================

test("Estudiante can read a jornada in their tenant (Agenda en modo solo lectura)", async () => {
  await seedJornadaAsignada();

  const estudianteDb = client("est-agenda-1", "tenant-1", "Estudiante");

  await assertSucceeds(
    getDoc(doc(estudianteDb, "tenants", "tenant-1", "jornadas", "jornada-1"))
  );
});

test("Asistente with permisoEdicionAgenda=true can update a jornada they are not assigned to", async () => {
  await seedJornadaAsignada();
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "usuarios", "asistente-con-permiso"), {
      tenantId: "tenant-1",
      email: "asistente-con-permiso@test.com",
      rol: "Asistente",
      permisoEdicionAgenda: true,
    });
  });

  const asistenteDb = client("asistente-con-permiso", "tenant-1", "Asistente");

  await assertSucceeds(
    updateDoc(doc(asistenteDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "en_curso",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

test("Editor with permisoEdicionAgenda=true can update a jornada they are not assigned to (mismo criterio que Asistente)", async () => {
  await seedJornadaAsignada();
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "usuarios", "editor-con-permiso"), {
      tenantId: "tenant-1",
      email: "editor-con-permiso@test.com",
      rol: "Editor",
      permisoEdicionAgenda: true,
    });
  });

  const editorDb = client("editor-con-permiso", "tenant-1", "Editor");

  await assertSucceeds(
    updateDoc(doc(editorDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "en_curso",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

test("Asistente WITHOUT permisoEdicionAgenda (flag=false) still cannot update a jornada they are not assigned to", async () => {
  await seedJornadaAsignada();
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "usuarios", "asistente-sin-permiso"), {
      tenantId: "tenant-1",
      email: "asistente-sin-permiso@test.com",
      rol: "Asistente",
      permisoEdicionAgenda: false,
    });
  });

  const asistenteDb = client("asistente-sin-permiso", "tenant-1", "Asistente");

  await assertFails(
    updateDoc(doc(asistenteDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "en_curso",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

test("Asistente without a usuarios/{uid} document at all still cannot update a jornada they are not assigned to (no revienta el get())", async () => {
  await seedJornadaAsignada();

  // A proposito, sin seedear usuarios/asistente-sin-doc: ejercita la guarda hasCurrentUser()
  // agregada junto con el flag -- sin ella, currentUser().permisoEdicionAgenda revienta la
  // regla entera para cualquier uid sin documento real (p.ej. datos de transicion).
  const asistenteDb = client("asistente-sin-doc", "tenant-1", "Asistente");

  await assertFails(
    updateDoc(doc(asistenteDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "en_curso",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

test("Maestro with permisoEdicionAgenda=true (dato inesperado) still cannot update a jornada from another instructor -- el flag esta acotado a Asistente/Editor", async () => {
  await seedJornadaAsignada();
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "usuarios", "maestro-con-flag-inesperado"), {
      tenantId: "tenant-1",
      email: "maestro-con-flag-inesperado@test.com",
      rol: "Maestro",
      permisoEdicionAgenda: true,
    });
  });

  const maestroDb = client("maestro-con-flag-inesperado", "tenant-1", "Maestro");

  await assertFails(
    updateDoc(doc(maestroDb, "tenants", "tenant-1", "jornadas", "jornada-1"), {
      estado: "en_curso",
      actualizadoEn: "2026-07-06T08:05:00.000Z",
    })
  );
});

// =========================================================================
// Ampliacion posterior al cierre inicial de la extension de matriz de roles (decision de
// producto explicita del usuario, ver CIERRE CENTRO DE ESTUDIOS.md): "eliminar" ya NO es
// exclusivo de Admin/SuperAdmin -- replica EXACTO el mismo criterio de tres OR que `update`
// (maestro asignado via instructorId, Asistente/Editor via permisoEdicionAgenda). El test
// "Asistente with permisoEdicionAgenda=true still cannot DELETE a jornada" que vivia aca
// documentaba el comportamiento VIEJO (delete = isAdmin() unicamente) y se reemplaza por
// esta seccion, que cubre la matriz completa igual que la seccion de `update` de arriba.
// =========================================================================

test("Admin can DELETE any jornada in their tenant regardless of instructorId", async () => {
  await seedJornadaAsignada();

  const adminDb = client("user-1", "tenant-1", "Admin");

  await assertSucceeds(
    deleteDoc(doc(adminDb, "tenants", "tenant-1", "jornadas", "jornada-1"))
  );
});

test("assigned instructor (Maestro) can DELETE their own jornada", async () => {
  await seedJornadaAsignada();

  const asignadoDb = client("maestro-asignado", "tenant-1", "Maestro");

  await assertSucceeds(
    deleteDoc(doc(asignadoDb, "tenants", "tenant-1", "jornadas", "jornada-1"))
  );
});

test("non-assigned instructor (Maestro) cannot DELETE another instructor's jornada", async () => {
  await seedJornadaAsignada();

  const intrusoDb = client("maestro-otro", "tenant-1", "Maestro");

  await assertFails(
    deleteDoc(doc(intrusoDb, "tenants", "tenant-1", "jornadas", "jornada-1"))
  );
});

test("Asistente with permisoEdicionAgenda=true CAN now DELETE a jornada they are not assigned to (mismo criterio que update)", async () => {
  await seedJornadaAsignada();
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "usuarios", "asistente-con-permiso-delete"), {
      tenantId: "tenant-1",
      email: "asistente-con-permiso-delete@test.com",
      rol: "Asistente",
      permisoEdicionAgenda: true,
    });
  });

  const asistenteDb = client("asistente-con-permiso-delete", "tenant-1", "Asistente");

  await assertSucceeds(
    deleteDoc(doc(asistenteDb, "tenants", "tenant-1", "jornadas", "jornada-1"))
  );
});

test("Editor with permisoEdicionAgenda=true CAN DELETE a jornada they are not assigned to (mismo criterio que Asistente)", async () => {
  await seedJornadaAsignada();
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "usuarios", "editor-con-permiso-delete"), {
      tenantId: "tenant-1",
      email: "editor-con-permiso-delete@test.com",
      rol: "Editor",
      permisoEdicionAgenda: true,
    });
  });

  const editorDb = client("editor-con-permiso-delete", "tenant-1", "Editor");

  await assertSucceeds(
    deleteDoc(doc(editorDb, "tenants", "tenant-1", "jornadas", "jornada-1"))
  );
});

test("Asistente WITHOUT permisoEdicionAgenda (flag=false) still cannot DELETE a jornada they are not assigned to", async () => {
  await seedJornadaAsignada();
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "usuarios", "asistente-sin-permiso-delete"), {
      tenantId: "tenant-1",
      email: "asistente-sin-permiso-delete@test.com",
      rol: "Asistente",
      permisoEdicionAgenda: false,
    });
  });

  const asistenteDb = client("asistente-sin-permiso-delete", "tenant-1", "Asistente");

  await assertFails(
    deleteDoc(doc(asistenteDb, "tenants", "tenant-1", "jornadas", "jornada-1"))
  );
});

test("Asistente without a usuarios/{uid} document at all still cannot DELETE a jornada they are not assigned to (no revienta el get())", async () => {
  await seedJornadaAsignada();

  // A proposito, sin seedear usuarios/asistente-sin-doc-delete: mismo chequeo que en
  // `update` para confirmar que hasCurrentUser() sigue blindando el get() tambien en delete.
  const asistenteDb = client("asistente-sin-doc-delete", "tenant-1", "Asistente");

  await assertFails(
    deleteDoc(doc(asistenteDb, "tenants", "tenant-1", "jornadas", "jornada-1"))
  );
});

test("student cannot DELETE a jornada", async () => {
  await seedJornadaAsignada();

  const estudianteDb = client("est-delete-1", "tenant-1", "Estudiante");

  await assertFails(
    deleteDoc(doc(estudianteDb, "tenants", "tenant-1", "jornadas", "jornada-1"))
  );
});

test("unlinked tutor cannot read student academic progress", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "tenants", "tenant-1", "progreso", "est-1", "asignaciones", "asig-1"),
      {
        tenantId: "tenant-1",
        asignacionId: "asig-1",
        paginasVistas: [1, 2],
        segundosUnicos: [],
      }
    );
  });

  await assertFails(
    getDoc(
      doc(
        client("tutor-2", "tenant-1", "Tutor", { email: "otro@test.com" }),
        "tenants",
        "tenant-1",
        "progreso",
        "est-1",
        "asignaciones",
        "asig-1"
      )
    )
  );
});

// Fase 0 (roster explicito de matricula): tenants/{t}/ejecucionesPrograma/{e}/inscripciones/{estudianteId}
const inscripcionPath = (db, tenantId, ejecucionId, estudianteId) => doc(
  db, "tenants", tenantId, "ejecucionesPrograma", ejecucionId, "inscripciones", estudianteId
);

test("instructor can enroll (create) a student into a roster in their own tenant", async () => {
  const instructorDb = client("maestro-1", "tenant-1", "Editor");

  await assertSucceeds(
    setDoc(inscripcionPath(instructorDb, "tenant-1", "ejecucion-1", "estudiante-1"), {
      estudianteId: "estudiante-1",
      ejecucionProgramaId: "ejecucion-1",
      tenantId: "tenant-1",
      estado: "activa",
      fechaInscripcion: "2026-07-08T00:00:00.000Z",
      inscritoPorUid: "maestro-1",
    })
  );
});

test("instructor can withdraw (delete) a student from a roster in their own tenant", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(inscripcionPath(context.firestore(), "tenant-1", "ejecucion-1", "estudiante-1"), {
      estudianteId: "estudiante-1",
      ejecucionProgramaId: "ejecucion-1",
      tenantId: "tenant-1",
      estado: "activa",
      fechaInscripcion: "2026-07-08T00:00:00.000Z",
      inscritoPorUid: "maestro-1",
    });
  });

  const instructorDb = client("maestro-1", "tenant-1", "Editor");

  await assertSucceeds(
    deleteDoc(inscripcionPath(instructorDb, "tenant-1", "ejecucion-1", "estudiante-1"))
  );
});

test("cross-tenant enrollment is denied even for an instructor role", async () => {
  const otroTenantDb = client("maestro-2", "tenant-2", "Editor");

  await assertFails(
    setDoc(inscripcionPath(otroTenantDb, "tenant-1", "ejecucion-1", "estudiante-1"), {
      estudianteId: "estudiante-1",
      ejecucionProgramaId: "ejecucion-1",
      tenantId: "tenant-1",
      estado: "activa",
      fechaInscripcion: "2026-07-08T00:00:00.000Z",
      inscritoPorUid: "maestro-2",
    })
  );
});

test("student and tutor roles cannot enroll students into a roster", async () => {
  await assertFails(
    setDoc(inscripcionPath(client("est-1", "tenant-1", "Estudiante"), "tenant-1", "ejecucion-1", "estudiante-1"), {
      estudianteId: "estudiante-1",
      ejecucionProgramaId: "ejecucion-1",
      tenantId: "tenant-1",
      estado: "activa",
      fechaInscripcion: "2026-07-08T00:00:00.000Z",
      inscritoPorUid: "est-1",
    })
  );

  await assertFails(
    setDoc(inscripcionPath(client("tutor-1", "tenant-1", "Tutor"), "tenant-1", "ejecucion-1", "estudiante-1"), {
      estudianteId: "estudiante-1",
      ejecucionProgramaId: "ejecucion-1",
      tenantId: "tenant-1",
      estado: "activa",
      fechaInscripcion: "2026-07-08T00:00:00.000Z",
      inscritoPorUid: "tutor-1",
    })
  );
});

test("tutor role can never read the enrollment roster (relaciones academicas sensibles)", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(inscripcionPath(context.firestore(), "tenant-1", "ejecucion-1", "estudiante-1"), {
      estudianteId: "estudiante-1",
      ejecucionProgramaId: "ejecucion-1",
      tenantId: "tenant-1",
      estado: "activa",
      fechaInscripcion: "2026-07-08T00:00:00.000Z",
      inscritoPorUid: "maestro-1",
    });
  });

  await assertFails(
    getDoc(inscripcionPath(client("tutor-1", "tenant-1", "Tutor"), "tenant-1", "ejecucion-1", "estudiante-1"))
  );
});

test("enrollment create is rejected when estudianteId/tenantId in the document do not match the path", async () => {
  const instructorDb = client("maestro-1", "tenant-1", "Editor");

  await assertFails(
    setDoc(inscripcionPath(instructorDb, "tenant-1", "ejecucion-1", "estudiante-1"), {
      estudianteId: "otro-estudiante",
      ejecucionProgramaId: "ejecucion-1",
      tenantId: "tenant-1",
      estado: "activa",
      fechaInscripcion: "2026-07-08T00:00:00.000Z",
      inscritoPorUid: "maestro-1",
    })
  );
});

test("enrollment roster cannot be updated directly (re-enroll requires delete + create)", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(inscripcionPath(context.firestore(), "tenant-1", "ejecucion-1", "estudiante-1"), {
      estudianteId: "estudiante-1",
      ejecucionProgramaId: "ejecucion-1",
      tenantId: "tenant-1",
      estado: "activa",
      fechaInscripcion: "2026-07-08T00:00:00.000Z",
      inscritoPorUid: "maestro-1",
    });
  });

  const instructorDb = client("maestro-1", "tenant-1", "Editor");

  await assertFails(
    updateDoc(inscripcionPath(instructorDb, "tenant-1", "ejecucion-1", "estudiante-1"), {
      estado: "retirada",
    })
  );
});

// Fase 1 (callable de asistencia): tenants/{t}/jornadas/{j}/asistencias/{estudianteId}
// Decision 3 de design.md: solo Admin SDK escribe (el callable), el cliente NUNCA
// escribe directo aunque sea instructor autenticado del mismo tenant.
const asistenciaPath = (db, tenantId, jornadaId, estudianteId) => doc(
  db, "tenants", tenantId, "jornadas", jornadaId, "asistencias", estudianteId
);

test("client write to asistencias is always denied, even for an instructor in the same tenant", async () => {
  const instructorDb = client("maestro-1", "tenant-1", "Editor");

  await assertFails(
    setDoc(asistenciaPath(instructorDb, "tenant-1", "jornada-1", "estudiante-1"), {
      estudianteId: "estudiante-1",
      horaEntrada: "2026-07-08T15:00:00.000Z",
    })
  );
});

test("instructor can read asistencias in their own tenant", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(asistenciaPath(context.firestore(), "tenant-1", "jornada-1", "estudiante-1"), {
      estudianteId: "estudiante-1",
      horaEntrada: "2026-07-08T15:00:00.000Z",
    });
  });

  const instructorDb = client("maestro-1", "tenant-1", "Editor");

  await assertSucceeds(
    getDoc(asistenciaPath(instructorDb, "tenant-1", "jornada-1", "estudiante-1"))
  );
});

test("cross-tenant read of asistencias is denied", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(asistenciaPath(context.firestore(), "tenant-1", "jornada-1", "estudiante-1"), {
      estudianteId: "estudiante-1",
      horaEntrada: "2026-07-08T15:00:00.000Z",
    });
  });

  const otroTenantDb = client("maestro-2", "tenant-2", "Editor");

  await assertFails(
    getDoc(asistenciaPath(otroTenantDb, "tenant-1", "jornada-1", "estudiante-1"))
  );
});

// WS-4 (Clase en Vivo §9): checkpoint de materiales. Lo escribe el STAFF desde el cliente
// (isInstructor + tenant); un no-instructor o un tenant ajeno no puede leer ni escribir.
const checkpointPath = (db, tenantId, jornadaId, asignacionId) => doc(
  db, "tenants", tenantId, "jornadas", jornadaId, "checkpointMateriales", asignacionId
);

test("un instructor puede escribir y leer un checkpoint de material en su tenant", async () => {
  const instructorDb = client("maestro-1", "tenant-1", "Maestro");
  await assertSucceeds(
    setDoc(checkpointPath(instructorDb, "tenant-1", "jor-1", "asig-1"), {
      asignacionId: "asig-1", jornadaId: "jor-1", tenantId: "tenant-1", estado: "practicado",
      registradoPorUid: "maestro-1", actualizadoEn: "2026-07-23T00:00:00.000Z",
    })
  );
  await assertSucceeds(getDoc(checkpointPath(instructorDb, "tenant-1", "jor-1", "asig-1")));
});

test("un Estudiante NO puede escribir ni leer un checkpoint de material", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(checkpointPath(context.firestore(), "tenant-1", "jor-1", "asig-1"), {
      asignacionId: "asig-1", estado: "usado",
    });
  });
  const estDb = client("est-1", "tenant-1", "Estudiante", { email: "e@test.com" });
  await assertFails(getDoc(checkpointPath(estDb, "tenant-1", "jor-1", "asig-1")));
  await assertFails(setDoc(checkpointPath(estDb, "tenant-1", "jor-1", "asig-2"), { estado: "usado" }));
});

test("un instructor de OTRO tenant no puede leer el checkpoint", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(checkpointPath(context.firestore(), "tenant-1", "jor-1", "asig-1"), { estado: "usado" });
  });
  const otroDb = client("maestro-2", "tenant-2", "Maestro");
  await assertFails(getDoc(checkpointPath(otroDb, "tenant-1", "jor-1", "asig-1")));
});

// WS-2 (Módulo Clase en Vivo §7/§11): metricasAsistencia. Escritura solo server-side (Admin
// SDK); lectura para staff, el tutor del alumno y el propio alumno (identidad por email).
const metricaAsistPath = (db, tenantId, estudianteId) => doc(
  db, "tenants", tenantId, "metricasAsistencia", estudianteId
);

const sembrarMetricaAsistencia = async (estudianteData) => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "estudiantes", "est-hijo"), {
      tenantId: "tenant-1", correo: "ale@test.com", tutor: { correo: "papa@test.com" },
      ...estudianteData,
    });
    await setDoc(metricaAsistPath(db, "tenant-1", "est-hijo"), {
      estudianteId: "est-hijo", tenantId: "tenant-1", minutosTotales: 120, clasesAsistidas: 2,
      actualizadoEn: "2026-07-22T00:00:00.000Z",
    });
  });
};

test("client write to metricasAsistencia is always denied, even for an instructor", async () => {
  const instructorDb = client("maestro-1", "tenant-1", "Editor");
  await assertFails(
    setDoc(metricaAsistPath(instructorDb, "tenant-1", "est-hijo"), { minutosTotales: 999 })
  );
});

test("instructor can read metricasAsistencia in their own tenant", async () => {
  await sembrarMetricaAsistencia();
  const instructorDb = client("maestro-1", "tenant-1", "Maestro");
  await assertSucceeds(getDoc(metricaAsistPath(instructorDb, "tenant-1", "est-hijo")));
});

test("cross-tenant read of metricasAsistencia is denied", async () => {
  await sembrarMetricaAsistencia();
  const otroDb = client("maestro-2", "tenant-2", "Maestro");
  await assertFails(getDoc(metricaAsistPath(otroDb, "tenant-1", "est-hijo")));
});

test("tutor can read the metricasAsistencia of their child, not of another student", async () => {
  await sembrarMetricaAsistencia();
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "estudiantes", "est-ajeno"), {
      tenantId: "tenant-1", correo: "otro@test.com", tutor: { correo: "otropapa@test.com" },
    });
    await setDoc(metricaAsistPath(db, "tenant-1", "est-ajeno"), {
      estudianteId: "est-ajeno", tenantId: "tenant-1", minutosTotales: 30, clasesAsistidas: 1,
      actualizadoEn: "2026-07-22T00:00:00.000Z",
    });
  });

  const tutorDb = client("tutor-1", "tenant-1", "Tutor", { email: "papa@test.com" });
  await assertSucceeds(getDoc(metricaAsistPath(tutorDb, "tenant-1", "est-hijo")));
  await assertFails(getDoc(metricaAsistPath(tutorDb, "tenant-1", "est-ajeno")));
});

test("estudiante can read their own metricasAsistencia (correo == su email)", async () => {
  await sembrarMetricaAsistencia();
  const estDb = client("est-user-1", "tenant-1", "Estudiante", { email: "ale@test.com" });
  await assertSucceeds(getDoc(metricaAsistPath(estDb, "tenant-1", "est-hijo")));
});

// Fix tutor-role-end-to-end (2026-07-14): verificación REAL (contra firestore.rules,
// no mocks) de que un Tutor puede leer al estudiante donde figura como acudiente
// (estudiante.tutor.correo == su email de login) y NO puede leer a otros.
test("tutor can read the student where they are the acudiente (tutor.correo == su email)", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "estudiantes", "est-hijo"), {
      tenantId: "tenant-1",
      nombres: "Alejandro",
      apellidos: "Tester",
      tutor: { correo: "papa@test.com", nombres: "Papa", apellidos: "Tester" },
    });
  });

  const tutorDb = client("tutor-1", "tenant-1", "Tutor", { email: "papa@test.com" });

  // Query como lo hace el resolver real (tutorStudentResolver.ts, post-ERR-0011): filtra
  // por tenantId Y tutor.correo -- el `list` requiere que tenantId sea parte del filtro
  // para que la regla pueda probarlo, no solo compararlo por documento.
  await assertSucceeds(
    getDocs(query(
      collection(tutorDb, "estudiantes"),
      where("tenantId", "==", "tenant-1"),
      where("tutor.correo", "==", "papa@test.com")
    ))
  );
});

test("tutor cannot read a student where they are NOT the acudiente", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "estudiantes", "est-ajeno"), {
      tenantId: "tenant-1",
      nombres: "Otro",
      apellidos: "Nino",
      tutor: { correo: "papa@test.com", nombres: "Papa", apellidos: "Tester" },
    });
  });

  // Un tutor con OTRO email no debe poder leer al estudiante de papa@test.com.
  const otroTutorDb = client("tutor-2", "tenant-1", "Tutor", { email: "distinto@test.com" });

  await assertFails(getDoc(doc(otroTutorDb, "estudiantes", "est-ajeno")));

  // Y tampoco puede burlar la regla consultando por el correo ajeno (el query no
  // coincide con su token.email, la regla lo rechaza) -- mismo patron con tenantId en
  // el filtro que usa el resolver real (ver test anterior).
  await assertFails(
    getDocs(query(
      collection(otroTutorDb, "estudiantes"),
      where("tenantId", "==", "tenant-1"),
      where("tutor.correo", "==", "papa@test.com")
    ))
  );
});

// Bug real (2026-09-01): el Tutor podía LEER al estudiante donde figura como acudiente pero
// nunca podía firmar consentimiento/contrato/autorización de imagen -- enviarFirma()
// (hooks/usePaginaFirma.ts) hace un updateDoc sobre este mismo documento, y `update` solo
// aceptaba isInstructor(). El tutor leía el documento, dibujaba la firma, y al dar "Aceptar"
// el updateDoc final siempre terminaba en permission-denied.
test("tutor can sign the contract (updateDoc limited to the signature fields)", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "estudiantes", "est-hijo-firma"), {
      tenantId: "tenant-1",
      nombres: "Alejandro",
      apellidos: "Tester",
      contratoServiciosFirmado: false,
      tutor: {
        correo: "papa@test.com", nombres: "Papa", apellidos: "Tester",
        numeroIdentificacion: "123", telefono: "3000000000",
      },
    });
  });

  const tutorDb = client("tutor-1", "tenant-1", "Tutor", { email: "papa@test.com" });

  await assertSucceeds(updateDoc(doc(tutorDb, "estudiantes", "est-hijo-firma"), {
    contratoServiciosFirmado: true,
    "tutor.firmaContratoDigital": "https://storage.example/firma.png",
  }));
});

test("tutor signing the contract cannot smuggle changes to their own identification data", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "estudiantes", "est-hijo-firma-2"), {
      tenantId: "tenant-1",
      nombres: "Alejandro",
      apellidos: "Tester",
      contratoServiciosFirmado: false,
      tutor: {
        correo: "papa2@test.com", nombres: "Papa", apellidos: "Tester",
        numeroIdentificacion: "123", telefono: "3000000000",
      },
    });
  });

  const tutorDb = client("tutor-2", "tenant-1", "Tutor", { email: "papa2@test.com" });

  await assertFails(updateDoc(doc(tutorDb, "estudiantes", "est-hijo-firma-2"), {
    contratoServiciosFirmado: true,
    "tutor.firmaContratoDigital": "https://storage.example/firma.png",
    "tutor.numeroIdentificacion": "999999",
  }));

  await assertFails(updateDoc(doc(tutorDb, "estudiantes", "est-hijo-firma-2"), {
    nombres: "Otro Nombre",
  }));
});

test("tutor who is NOT the acudiente cannot sign another student's contract", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "estudiantes", "est-ajeno-firma"), {
      tenantId: "tenant-1",
      nombres: "Otro",
      apellidos: "Nino",
      contratoServiciosFirmado: false,
      tutor: {
        correo: "papa@test.com", nombres: "Papa", apellidos: "Tester",
        numeroIdentificacion: "123", telefono: "3000000000",
      },
    });
  });

  const otroTutorDb = client("tutor-3", "tenant-1", "Tutor", { email: "distinto@test.com" });

  await assertFails(updateDoc(doc(otroTutorDb, "estudiantes", "est-ajeno-firma"), {
    contratoServiciosFirmado: true,
    "tutor.firmaContratoDigital": "https://storage.example/firma.png",
  }));
});

// Bug real (2026-09-02): mismo patrón que la firma de tutor arriba, pero sobre
// usuarios/{uid} -- un colaborador (Asistente/Editor/Maestro/Admin) firmando su propio
// Contrato Laboral/Prestación de Servicios (usuariosApi.ts::guardarFirmaContratoUsuario)
// siempre chocaba con `allow update: if false` sin excepción, para CUALQUIER rol.
const CONTRATO_COLABORADOR_BASE = {
  sueldoBase: 1500000,
  duracionMeses: 12,
  tipoVinculacion: "Prestacion de Servicios",
  fechaInicio: "2026-01-01",
  lugarEjecucion: "Sede Principal",
  firmado: false,
};

test("collaborator (Asistente) can sign their own labor contract (updateDoc limited to contrato.firmado/firmaDigital)", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "usuarios", "asistente-1"), {
      tenantId: "tenant-1",
      email: "asistente@test.com",
      rol: "Asistente",
      contrato: CONTRATO_COLABORADOR_BASE,
    });
  });

  const asistenteDb = client("asistente-1", "tenant-1", "Asistente", { email: "asistente@test.com" });

  await assertSucceeds(updateDoc(doc(asistenteDb, "usuarios", "asistente-1"), {
    "contrato.firmado": true,
    "contrato.firmaDigital": "https://storage.example/firma-colaborador.png",
  }));
});

test("collaborator signing their contract cannot smuggle changes to sueldoBase/duracionMeses/etc", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "usuarios", "maestro-1"), {
      tenantId: "tenant-1",
      email: "maestro@test.com",
      rol: "Maestro",
      contrato: CONTRATO_COLABORADOR_BASE,
    });
  });

  const maestroDb = client("maestro-1", "tenant-1", "Maestro", { email: "maestro@test.com" });

  await assertFails(updateDoc(doc(maestroDb, "usuarios", "maestro-1"), {
    "contrato.firmado": true,
    "contrato.firmaDigital": "https://storage.example/firma-colaborador.png",
    "contrato.sueldoBase": 99999999,
  }));

  await assertFails(updateDoc(doc(maestroDb, "usuarios", "maestro-1"), {
    email: "otro-correo@test.com",
  }));
});

test("collaborator cannot sign another collaborator's labor contract", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "usuarios", "editor-ajeno"), {
      tenantId: "tenant-1",
      email: "editor-ajeno@test.com",
      rol: "Editor",
      contrato: CONTRATO_COLABORADOR_BASE,
    });
  });

  const otroDb = client("editor-2", "tenant-1", "Editor", { email: "editor-2@test.com" });

  await assertFails(updateDoc(doc(otroDb, "usuarios", "editor-ajeno"), {
    "contrato.firmado": true,
    "contrato.firmaDigital": "https://storage.example/firma-colaborador.png",
  }));
});

test("even Admin cannot update usuarios/{uid} outside the collaborator self-signature exception", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "usuarios", "staff-1"), {
      tenantId: "tenant-1",
      email: "staff@test.com",
      rol: "Editor",
    });
  });

  const adminDb = client("admin-1", "tenant-1", "Admin", { email: "admin@test.com" });

  await assertFails(updateDoc(doc(adminDb, "usuarios", "staff-1"), {
    rol: "Admin",
  }));
});

// Bug real (2026-09-02): confirma la causa raiz de que ReportarPagoPublico.tsx estuviera
// completamente roto (nadie podia usarlo, ni siquiera el tutor legitimo). El componente
// resolvia el estudiante con un query directo del cliente
// (where('numeroIdentificacion', '==', X) sobre TODA la coleccion estudiantes, sin auth) --
// esa query SIEMPRE fallaba con permission-denied, sin importar login, porque no hay forma
// de acotarla por tenant/tutor.correo para que Firestore pueda probar la regla `read` contra
// el resultado potencial. Los 2 tests de UI existentes mockeaban la llamada, por eso nunca se
// detecto. Fix real: functions/pagosPublicos.js (Cloud Functions publicas, Admin SDK) --
// estos 2 tests quedan como regresion permanente de que la via de cliente directo sigue (y
// debe seguir) fallando.
test("regression: anonymous query by numeroIdentificacion over the whole estudiantes collection always fails (why ReportarPagoPublico moved to Cloud Functions)", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "estudiantes", "est-x"), {
      tenantId: "tenant-1", numeroIdentificacion: "12345", nombres: "Ale", apellidos: "Test",
      tutor: { correo: "papa@test.com" },
    });
  });
  const anonDb = environment.unauthenticatedContext().firestore();
  await assertFails(
    getDocs(query(collection(anonDb, "estudiantes"), where("numeroIdentificacion", "==", "12345")))
  );
});

test("regression: same query authenticated as the owning Tutor STILL fails -- the query itself never filters by tutor.correo", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "estudiantes", "est-y"), {
      tenantId: "tenant-1", numeroIdentificacion: "67890", nombres: "Beto", apellidos: "Test",
      tutor: { correo: "papa2@test.com" },
    });
  });
  const tutorDb = client("tutor-inv-1", "tenant-1", "Tutor", { email: "papa2@test.com" });
  await assertFails(
    getDocs(query(collection(tutorDb, "estudiantes"), where("numeroIdentificacion", "==", "67890")))
  );
});

// Fix 2026-07-16 (bug reportado: Estudiante no veía material ni clases): a diferencia de
// Tutor (que ya tenía su caso desde el fix 2026-07-14), nunca se agregó el caso análogo
// para que el propio Estudiante lea SU PROPIO doc por `correo == su email` -- la query real
// de resolveStudentsForConsultor(tenantId, email, esTutor=false) siempre fallaba.
test("student can read their own student record (correo == su email)", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "estudiantes", "est-propio"), {
      tenantId: "tenant-1",
      nombres: "Ale",
      apellidos: "Estudiante",
      correo: "ale@test.com",
    });
  });

  const estudianteDb = client("est-user-1", "tenant-1", "Estudiante", { email: "ale@test.com" });

  // Query como lo hace el resolver real (post-ERR-0011): filtra por tenantId y correo ==
  // su propio email -- tenantId debe estar en el filtro para que el `list` sea probable.
  await assertSucceeds(
    getDocs(query(
      collection(estudianteDb, "estudiantes"),
      where("tenantId", "==", "tenant-1"),
      where("correo", "==", "ale@test.com")
    ))
  );
});

test("student cannot read another student's record", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "estudiantes", "est-ajeno-2"), {
      tenantId: "tenant-1",
      nombres: "Otro",
      apellidos: "Nino",
      correo: "ale@test.com",
    });
  });

  const otroEstudianteDb = client("est-user-2", "tenant-1", "Estudiante", { email: "distinto@test.com" });

  await assertFails(getDoc(doc(otroEstudianteDb, "estudiantes", "est-ajeno-2")));
  await assertFails(
    getDocs(query(
      collection(otroEstudianteDb, "estudiantes"),
      where("tenantId", "==", "tenant-1"),
      where("correo", "==", "ale@test.com")
    ))
  );
});

// Fix tutor-role-end-to-end (2026-07-14): el Tutor puede LEER las jornadas de su tenant
// (Agenda solo lectura; el cliente filtra a las clases del hijo).
test("tutor can read jornadas in their tenant (read-only agenda)", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "tenants", "tenant-1", "jornadas", "jor-tutor-1"), {
      tenantId: "tenant-1",
      grupoId: "grupo-infantil",
      sedeId: "sede-1",
      horaInicio: "17:00",
      horaFin: "18:00",
      estado: "confirmada",
    });
  });

  const tutorDb = client("tutor-1", "tenant-1", "Tutor", { email: "papa@test.com" });
  await assertSucceeds(getDoc(doc(tutorDb, "tenants", "tenant-1", "jornadas", "jor-tutor-1")));
});

test("tutor from another tenant cannot read jornadas", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "tenants", "tenant-1", "jornadas", "jor-tutor-2"), {
      tenantId: "tenant-1", grupoId: "grupo-infantil", sedeId: "sede-1", estado: "confirmada",
    });
  });
  const otroTutorDb = client("tutor-9", "tenant-2", "Tutor", { email: "otro@test.com" });
  await assertFails(getDoc(doc(otroTutorDb, "tenants", "tenant-1", "jornadas", "jor-tutor-2")));
});

// Fix tutor-role-end-to-end (2026-07-14): buzón de notificaciones scoped por estudiante.
test("tutor can read notifications of their child, estudiante of their own, not others", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    // Estudiante hijo del tutor papa@test.com
    await setDoc(doc(db, "estudiantes", "est-hijo"), {
      tenantId: "tenant-1", nombres: "Ale", correo: "ale@test.com",
      tutor: { correo: "papa@test.com" },
    });
    // Estudiante ajeno
    await setDoc(doc(db, "estudiantes", "est-ajeno"), {
      tenantId: "tenant-1", nombres: "Otro", correo: "otro-est@test.com",
      tutor: { correo: "otropapa@test.com" },
    });
    // ERR-0011: tenantId agregado al modelo -- ver tipos.ts::NotificacionHistorial.
    await setDoc(doc(db, "historialNotificaciones", "notif-hijo"), {
      tenantId: "tenant-1", estudianteId: "est-hijo", mensaje: "Pago al día", tipo: "RecordatorioPago", leida: false, fecha: "2026-07-14",
    });
    await setDoc(doc(db, "historialNotificaciones", "notif-ajeno"), {
      tenantId: "tenant-1", estudianteId: "est-ajeno", mensaje: "Otra", tipo: "Bienvenida", leida: false, fecha: "2026-07-14",
    });
  });

  const tutorDb = client("tutor-1", "tenant-1", "Tutor", { email: "papa@test.com" });
  // Lee la de su hijo (get)
  await assertSucceeds(getDoc(doc(tutorDb, "historialNotificaciones", "notif-hijo")));
  // Query de lista scoped a su hijo (post-ERR-0011: tenantId debe estar en el filtro,
  // igual que en obtenerNotificacionesPorEstudiantes -- ver servicios/notificacionesApi.ts).
  await assertSucceeds(getDocs(query(
    collection(tutorDb, "historialNotificaciones"),
    where("tenantId", "==", "tenant-1"),
    where("estudianteId", "==", "est-hijo")
  )));
  // NO la del estudiante ajeno
  await assertFails(getDoc(doc(tutorDb, "historialNotificaciones", "notif-ajeno")));

  // El estudiante lee la suya por correo propio
  const estDb = client("est-user-1", "tenant-1", "Estudiante", { email: "ale@test.com" });
  await assertSucceeds(getDoc(doc(estDb, "historialNotificaciones", "notif-hijo")));
});

test("tutor can mark notification as read (only 'leida' field)", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "estudiantes", "est-hijo2"), {
      tenantId: "tenant-1", nombres: "Ale2", correo: "ale2@test.com", tutor: { correo: "papa2@test.com" },
    });
    await setDoc(doc(db, "historialNotificaciones", "notif-2"), {
      tenantId: "tenant-1", estudianteId: "est-hijo2", mensaje: "x", tipo: "Bienvenida", leida: false, fecha: "2026-07-14",
    });
  });
  const tutorDb = client("tutor-2", "tenant-1", "Tutor", { email: "papa2@test.com" });
  // Solo cambiar leida -> OK
  await assertSucceeds(updateDoc(doc(tutorDb, "historialNotificaciones", "notif-2"), { leida: true }));
  // Cambiar el mensaje -> rechazado
  await assertFails(updateDoc(doc(tutorDb, "historialNotificaciones", "notif-2"), { mensaje: "hackeado" }));
});

// Banco de preguntas de quiz (fix del gap "no hay forma de editar preguntas reales de un
// quiz" -- QuizView.tsx usaba siempre una pregunta hardcodeada porque no existía ninguna
// colección de contenido pedagógico para quizzes).
test("staff in the tenant can read, create, and update the raw question bank", async () => {
  const maestroDb = client("maestro-quiz-1", "tenant-1", "Maestro");

  await assertSucceeds(
    setDoc(doc(maestroDb, "tenants", "tenant-1", "quizzes", "recurso-quiz-1"), {
      recursoId: "recurso-quiz-1",
      tenantId: "tenant-1",
      preguntas: [{ id: "p1", enunciado: "¿Qué es un poomsae?", opciones: ["Una forma", "Un arma"], respuestaCorrecta: "Una forma" }],
      actualizadoPorUid: "maestro-quiz-1",
      actualizadoEn: "2026-07-16T00:00:00.000Z",
    })
  );

  await assertSucceeds(
    updateDoc(doc(maestroDb, "tenants", "tenant-1", "quizzes", "recurso-quiz-1"), {
      preguntas: [{ id: "p1", enunciado: "¿Qué es un poomsae? (editado)", opciones: ["Una forma", "Un arma"], respuestaCorrecta: "Una forma" }],
    })
  );

  await assertSucceeds(
    getDoc(doc(maestroDb, "tenants", "tenant-1", "quizzes", "recurso-quiz-1"))
  );
});

test("students and tutors cannot read the raw question bank, while unrelated learning resources remain readable", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "tenants", "tenant-1", "quizzes", "recurso-quiz-2"), {
      recursoId: "recurso-quiz-2",
      tenantId: "tenant-1",
      preguntas: [{ id: "p1", enunciado: "x", opciones: ["a", "b"], respuestaCorrecta: "a" }],
      actualizadoPorUid: "maestro-1",
      actualizadoEn: "2026-07-16T00:00:00.000Z",
    });
    await setDoc(doc(db, "tenants", "tenant-1", "recursos", "recurso-video-1"), {
      tenantId: "tenant-1",
      tipo: "video",
      titulo: "Material sin respuestas",
    });
  });

  const estudianteDb = client("est-quiz-1", "tenant-1", "Estudiante");
  await assertFails(getDoc(doc(estudianteDb, "tenants", "tenant-1", "quizzes", "recurso-quiz-2")));
  await assertFails(
    updateDoc(doc(estudianteDb, "tenants", "tenant-1", "quizzes", "recurso-quiz-2"), { preguntas: [] })
  );
  await assertSucceeds(getDoc(doc(estudianteDb, "tenants", "tenant-1", "recursos", "recurso-video-1")));

  const tutorDb = client("tutor-quiz-1", "tenant-1", "Tutor");
  await assertFails(getDoc(doc(tutorDb, "tenants", "tenant-1", "quizzes", "recurso-quiz-2")));
  await assertFails(
    updateDoc(doc(tutorDb, "tenants", "tenant-1", "quizzes", "recurso-quiz-2"), { preguntas: [] })
  );
});

test("instructor from another tenant cannot read or write the raw question bank", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "tenants", "tenant-1", "quizzes", "recurso-quiz-3"), {
      recursoId: "recurso-quiz-3",
      tenantId: "tenant-1",
      preguntas: [],
      actualizadoPorUid: "maestro-1",
      actualizadoEn: "2026-07-16T00:00:00.000Z",
    });
  });

  const otroTenantDb = client("maestro-otro-tenant", "tenant-2", "Editor");
  await assertFails(
    getDoc(doc(otroTenantDb, "tenants", "tenant-1", "quizzes", "recurso-quiz-3"))
  );
  await assertFails(
    updateDoc(doc(otroTenantDb, "tenants", "tenant-1", "quizzes", "recurso-quiz-3"), { preguntas: [] })
  );
});

test("clients cannot directly write quiz attempts containing answers or quiz metrics", async () => {
  const studentDb = client("est-quiz-attempt-1", "tenant-1", "Estudiante");
  const staffDb = client("maestro-quiz-attempt-1", "tenant-1", "Maestro");
  const attemptPath = ["tenants", "tenant-1", "quizzes", "recurso-quiz-1", "attempts", "attempt-1"];
  const payload = {
    studentId: "est-quiz-attempt-1",
    answers: [{ questionId: "p1", selected: "a" }],
    quizMetrics: { score: 100, correct: 1, total: 1 },
  };

  await assertFails(setDoc(doc(studentDb, ...attemptPath), payload));
  await assertFails(setDoc(doc(staffDb, ...attemptPath), payload));

  const answerPath = [...attemptPath, "answers", "question-1"];
  const metricPath = ["tenants", "tenant-1", "quizMetrics", "assignment-1"];
  for (const db of [studentDb, staffDb]) {
    await assertFails(setDoc(doc(db, ...answerPath), { questionId: "question-1" }));
    await assertFails(setDoc(doc(db, ...metricPath), { assignmentId: "assignment-1" }));
  }
});

// =========================================================================
// Visualizaciones de video de YouTube (reemplazo de Drive SOLO para video, decisión
// de producto 2026-07 -- ver firestore.rules y servicios/academico/visualizacionRepository.ts).
// Reusa canReadProgress-like criteria (isInstructor en vez de isAdmin) y
// canWriteOwnStudentProgress, ya cubiertos por los tests de `progreso` de arriba, pero
// nadie había verificado puntualmente el caso cross-tenant ni la matriz de roles staff
// sobre esta colección concreta (path por RECURSO -> alumno, no alumno -> asignación).
// =========================================================================

const visualizacionPath = (db, tenantId, recursoId, uid) => doc(
  db, "tenants", tenantId, "visualizaciones", recursoId, "alumnos", uid
);

const VISUALIZACION_DATA = {
  tenantId: "tenant-1",
  recursoId: "recurso-video-1",
  porcentajeVisto: 40,
  completado: false,
  vecesIniciado: 1,
};

test("student can read their own visualizaciones doc in their tenant", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      visualizacionPath(context.firestore(), "tenant-1", "recurso-video-1", "est-1"),
      VISUALIZACION_DATA
    );
  });

  const estudianteDb = client("est-1", "tenant-1", "Estudiante");

  await assertSucceeds(
    getDoc(visualizacionPath(estudianteDb, "tenant-1", "recurso-video-1", "est-1"))
  );
});

test("student cannot read another student's visualizaciones doc in the same tenant", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      visualizacionPath(context.firestore(), "tenant-1", "recurso-video-1", "est-ajeno"),
      { ...VISUALIZACION_DATA, tenantId: "tenant-1" }
    );
  });

  const estudianteDb = client("est-1", "tenant-1", "Estudiante");

  await assertFails(
    getDoc(visualizacionPath(estudianteDb, "tenant-1", "recurso-video-1", "est-ajeno"))
  );
});

// Caso mas importante para el dueño del producto: un alumno de OTRO tenant no puede
// leer, aunque el recurso/uid coincidan.
test("student from another tenant cannot read a visualizaciones doc (cross-tenant read denied)", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      visualizacionPath(context.firestore(), "tenant-1", "recurso-video-1", "est-1"),
      VISUALIZACION_DATA
    );
  });

  const otroTenantDb = client("est-2", "tenant-2", "Estudiante");

  await assertFails(
    getDoc(visualizacionPath(otroTenantDb, "tenant-1", "recurso-video-1", "est-1"))
  );
});

// isInstructor() cubre Admin/Editor/Asistente/Maestro/SuperAdmin -- necesario para que
// el reporte de staff (Paso 7) pueda leer el progreso de cualquier alumno de su tenant.
test("staff roles (Admin, Editor, Asistente, Maestro) can read any student's visualizaciones doc in their own tenant", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      visualizacionPath(context.firestore(), "tenant-1", "recurso-video-1", "est-1"),
      VISUALIZACION_DATA
    );
  });

  for (const rol of ["Admin", "Editor", "Asistente", "Maestro"]) {
    const staffDb = client(`staff-${rol}`, "tenant-1", rol);
    await assertSucceeds(
      getDoc(visualizacionPath(staffDb, "tenant-1", "recurso-video-1", "est-1"))
    );
  }
});

test("instructor from another tenant cannot read a visualizaciones doc", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      visualizacionPath(context.firestore(), "tenant-1", "recurso-video-1", "est-1"),
      VISUALIZACION_DATA
    );
  });

  const otroTenantDb = client("maestro-otro-tenant", "tenant-2", "Maestro");

  await assertFails(
    getDoc(visualizacionPath(otroTenantDb, "tenant-1", "recurso-video-1", "est-1"))
  );
});

test("linked tutor can read their child's visualizaciones doc", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "tenants", "tenant-1", "vinculos", "tutor@test.com_est-1"),
      {
        tenantId: "tenant-1",
        tutorEmail: "tutor@test.com",
        estudianteId: "est-1",
      }
    );
    await setDoc(
      visualizacionPath(context.firestore(), "tenant-1", "recurso-video-1", "est-1"),
      VISUALIZACION_DATA
    );
  });

  const tutorDb = client("tutor-1", "tenant-1", "Tutor", { email: "tutor@test.com" });

  const snapshot = await assertSucceeds(
    getDoc(visualizacionPath(tutorDb, "tenant-1", "recurso-video-1", "est-1"))
  );
  assert.equal(snapshot.data().porcentajeVisto, 40);
});

test("unlinked tutor cannot read a student's visualizaciones doc", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      visualizacionPath(context.firestore(), "tenant-1", "recurso-video-1", "est-1"),
      VISUALIZACION_DATA
    );
  });

  const tutorDb = client("tutor-2", "tenant-1", "Tutor", { email: "otro@test.com" });

  await assertFails(
    getDoc(visualizacionPath(tutorDb, "tenant-1", "recurso-video-1", "est-1"))
  );
});

test("student can write their own visualizaciones doc", async () => {
  const estudianteDb = client("est-1", "tenant-1", "Estudiante");

  await assertSucceeds(
    setDoc(
      visualizacionPath(estudianteDb, "tenant-1", "recurso-video-1", "est-1"),
      VISUALIZACION_DATA
    )
  );
});

test("student cannot write another student's visualizaciones doc (same tenant or another tenant)", async () => {
  const estudianteDb = client("est-1", "tenant-1", "Estudiante");

  await assertFails(
    setDoc(
      visualizacionPath(estudianteDb, "tenant-1", "recurso-video-1", "est-ajeno"),
      VISUALIZACION_DATA
    )
  );

  const otroTenantDb = client("est-2", "tenant-2", "Estudiante");

  await assertFails(
    setDoc(
      visualizacionPath(otroTenantDb, "tenant-1", "recurso-video-1", "est-1"),
      VISUALIZACION_DATA
    )
  );
});

test("tutor cannot write student visualizaciones but can read it in same tenant", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "tenants", "tenant-1", "vinculos", "tutor@test.com_est-1"),
      {
        tenantId: "tenant-1",
        tutorEmail: "tutor@test.com",
        estudianteId: "est-1",
      }
    );
    await setDoc(
      visualizacionPath(context.firestore(), "tenant-1", "recurso-video-1", "est-1"),
      VISUALIZACION_DATA
    );
  });

  const tutorDb = client("tutor-1", "tenant-1", "Tutor", { email: "tutor@test.com" });

  await assertSucceeds(
    getDoc(visualizacionPath(tutorDb, "tenant-1", "recurso-video-1", "est-1"))
  );

  await assertFails(
    setDoc(
      visualizacionPath(tutorDb, "tenant-1", "recurso-video-1", "est-1"),
      { ...VISUALIZACION_DATA, porcentajeVisto: 99, completado: true, vecesIniciado: 2 }
    )
  );
});

// =========================================================================
// ERR-0011 -- aislamiento por tenant en 7 colecciones raiz que se leian SIN filtro de
// tenant en cada login (context/DataContext.tsx::cargarTodo): estudiantes, usuarios,
// finanzas, eventos, programas, historialNotificaciones, solicitudesCompra. Cada bloque
// prueba (a) que el mismo tenant SIGUE funcionando (regresion) y (b) que un tenant
// distinto queda bloqueado -- el caso (b) es el que fallaria contra las reglas viejas
// (isInstructor()/isAdmin() sin comparar tenantId), asi que confirma que el fix realmente
// cierra el hueco y no es un test que hubiera pasado igual antes.
// =========================================================================

test("ERR-0011 estudiantes: mismo tenant lee, otro tenant NO puede leer/actualizar/borrar", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "estudiantes", "est-t1"), {
      tenantId: "tenant-1", nombres: "Del Tenant 1", correo: "t1@test.com",
    });
  });

  const staffT1 = client("staff-t1", "tenant-1", "Admin");
  const staffT2 = client("staff-t2", "tenant-2", "Admin");

  // Regresion: mismo tenant sigue pudiendo leer (get y list scoped).
  await assertSucceeds(getDoc(doc(staffT1, "estudiantes", "est-t1")));
  await assertSucceeds(getDocs(query(collection(staffT1, "estudiantes"), where("tenantId", "==", "tenant-1"))));

  // Fix real: Admin de OTRO tenant no puede leer, actualizar ni borrar (con las reglas
  // viejas, isInstructor() alcanzaba sin importar el tenant -- estas 3 llamadas hubieran
  // pasado con assertSucceeds antes del fix).
  await assertFails(getDoc(doc(staffT2, "estudiantes", "est-t1")));
  await assertFails(updateDoc(doc(staffT2, "estudiantes", "est-t1"), { nombres: "Hackeado" }));
  await assertFails(deleteDoc(doc(staffT2, "estudiantes", "est-t1")));
});

test("ERR-0011 usuarios: list scoped al propio tenant funciona, list sin filtro (con datos de otro tenant) es rechazado", async () => {
  // beforeEach ya siembra user-1/tenant-1 y user-2/tenant-2.
  const adminT1 = client("user-1", "tenant-1", "Admin");

  // Regresion: list CON where('tenantId', ...) sigue funcionando.
  const snap = await assertSucceeds(
    getDocs(query(collection(adminT1, "usuarios"), where("tenantId", "==", "tenant-1")))
  );
  assert.equal(snap.size, 1);

  // Fix real: list SIN filtro es rechazado por completo en cuanto hay datos de otro
  // tenant en la coleccion (antes: isAdmin() a secas dejaba pasar la coleccion entera).
  await assertFails(getDocs(collection(adminT1, "usuarios")));
});

test("ERR-0011 programas: mismo tenant lee/escribe, otro tenant NO puede leer ni escribir", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "programas", "prog-t1"), {
      tenantId: "tenant-1", nombre: "Poomsae", activo: true,
    });
  });

  const staffT1 = client("staff-t1", "tenant-1", "Admin");
  const staffT2 = client("staff-t2", "tenant-2", "Admin");

  await assertSucceeds(getDoc(doc(staffT1, "programas", "prog-t1")));

  await assertFails(getDoc(doc(staffT2, "programas", "prog-t1")));
  await assertFails(updateDoc(doc(staffT2, "programas", "prog-t1"), { nombre: "Hackeado" }));
  await assertFails(deleteDoc(doc(staffT2, "programas", "prog-t1")));
  await assertFails(
    setDoc(doc(staffT2, "programas", "prog-otro-tenant"), { tenantId: "tenant-1", nombre: "Intento", activo: true })
  );
});

test("ERR-0011 finanzas: mismo tenant lee/escribe, otro tenant NO puede leer ni escribir movimientos ajenos", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "finanzas", "mov-t1"), {
      tenantId: "tenant-1", tipo: "Ingreso", categoria: "Mensualidad", monto: 100000,
      descripcion: "Pago", fecha: "2026-07-01", sedeId: "sede-1",
    });
  });

  const staffT1 = client("staff-t1", "tenant-1", "Admin");
  const staffT2 = client("staff-t2", "tenant-2", "Admin");

  await assertSucceeds(getDoc(doc(staffT1, "finanzas", "mov-t1")));

  await assertFails(getDoc(doc(staffT2, "finanzas", "mov-t1")));
  await assertFails(updateDoc(doc(staffT2, "finanzas", "mov-t1"), { monto: 999 }));
  await assertFails(deleteDoc(doc(staffT2, "finanzas", "mov-t1")));
});

test("ERR-0011 eventos: mismo tenant lee/escribe, otro tenant NO puede leer ni escribir", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "eventos", "evt-t1"), {
      tenantId: "tenant-1", nombre: "Torneo", lugar: "Sede 1",
      fechaEvento: "2026-09-01", fechaInicioInscripcion: "2026-08-01", fechaFinInscripcion: "2026-08-20", valor: 0,
    });
  });

  const staffT1 = client("staff-t1", "tenant-1", "Admin");
  const staffT2 = client("staff-t2", "tenant-2", "Admin");

  await assertSucceeds(getDoc(doc(staffT1, "eventos", "evt-t1")));

  await assertFails(getDoc(doc(staffT2, "eventos", "evt-t1")));
  await assertFails(updateDoc(doc(staffT2, "eventos", "evt-t1"), { nombre: "Hackeado" }));
  await assertFails(deleteDoc(doc(staffT2, "eventos", "evt-t1")));
});

test("ERR-0011 solicitudesCompra: mismo tenant lee/escribe, otro tenant NO puede leer ni escribir", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "solicitudesCompra", "sc-t1"), {
      tenantId: "tenant-1",
      estudiante: { id: "est-1", nombres: "Ana", apellidos: "Gomez" },
      implemento: { id: "imp-1", nombre: "Dobok", categoria: "Uniformes" },
      variacion: { id: "v-1", descripcion: "Talla 1", precio: 100000 },
      fechaSolicitud: "2026-07-01",
      estado: "Pendiente",
    });
  });

  const staffT1 = client("staff-t1", "tenant-1", "Admin");
  const staffT2 = client("staff-t2", "tenant-2", "Admin");

  await assertSucceeds(getDoc(doc(staffT1, "solicitudesCompra", "sc-t1")));

  await assertFails(getDoc(doc(staffT2, "solicitudesCompra", "sc-t1")));
  await assertFails(updateDoc(doc(staffT2, "solicitudesCompra", "sc-t1"), { estado: "Aprobada" }));
  await assertFails(deleteDoc(doc(staffT2, "solicitudesCompra", "sc-t1")));
  // Crear una solicitud "propia" (tenantId: tenant-1) autenticado como staff de tenant-2 --
  // debe rechazarse por request.resource.data.tenantId != currentTenantId().
  await assertFails(
    setDoc(doc(staffT2, "solicitudesCompra", "sc-cross"), {
      tenantId: "tenant-1",
      estudiante: { id: "est-1", nombres: "Ana", apellidos: "Gomez" },
      implemento: { id: "imp-1", nombre: "Dobok", categoria: "Uniformes" },
      variacion: { id: "v-1", descripcion: "Talla 1", precio: 100000 },
      fechaSolicitud: "2026-07-01",
      estado: "Pendiente",
    })
  );
});

test("ERR-0011 historialNotificaciones: staff del mismo tenant lee, staff de OTRO tenant NO puede leer ni crear", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "historialNotificaciones", "notif-t1"), {
      tenantId: "tenant-1", estudianteId: "est-cualquiera", mensaje: "Recordatorio",
      tipo: "RecordatorioPago", leida: false, fecha: "2026-07-14",
    });
  });

  const staffT1 = client("staff-t1", "tenant-1", "Admin");
  const staffT2 = client("staff-t2", "tenant-2", "Admin");

  // Regresion: staff del propio tenant sigue viendo el buzon completo (antes, con las
  // reglas viejas, isInstructor() alcanzaba SIN validar tenant -- este era el hueco de
  // mayor volumen: se dispara en cada carga del buzon de notificaciones).
  await assertSucceeds(getDoc(doc(staffT1, "historialNotificaciones", "notif-t1")));

  await assertFails(getDoc(doc(staffT2, "historialNotificaciones", "notif-t1")));
  await assertFails(
    setDoc(doc(staffT2, "historialNotificaciones", "notif-cross"), {
      tenantId: "tenant-1", estudianteId: "est-cualquiera", mensaje: "Intento",
      tipo: "Bienvenida", leida: false, fecha: "2026-07-14",
    })
  );
});

// =========================================================================
// SDD pricing-cupo-real (D7, design.md "Protecting billing-affecting tenant fields"):
// sedeBonusOtorgada/sedeBonusOtorgadaEn/sedesExtraContratadas/equipoTecnicoExtraContratado
// ya NO son escribibles por el cliente en un `update` de tenants/{tenantId} -- antes
// cualquier Admin del club podia otorgarse una sede o un cupo de equipo tecnico extra
// gratis con un `updateDoc(increment(...))` directo desde la consola del navegador (bug
// real cerrado por este cambio, ver servicios/configuracionApi.ts::actualizarCapacidadClub
// pre-fix). Solo el Admin SDK (Cloud Functions,
// functions/academico/capacidad.js::actualizarExtrasContratados) puede seguir
// escribiendolos, porque bypasea las reglas de Firestore por completo --
// withSecurityRulesDisabled() simula exactamente ese bypass, el mismo mecanismo que usa el
// SDK Admin en produccion. beforeEach ya siembra tenants/tenant-1 (tenantId/slug/nombreClub,
// sin ninguno de los 4 campos protegidos).
// =========================================================================

const CAMPOS_FACTURACION_INMUTABLES = [
  ["sedeBonusOtorgada", true],
  ["sedeBonusOtorgadaEn", "2026-07-31T00:00:00.000Z"],
  ["sedesExtraContratadas", 1],
  ["equipoTecnicoExtraContratado", 1],
];

for (const [campo, valor] of CAMPOS_FACTURACION_INMUTABLES) {
  test(`admin cannot write tenants/{tenantId}.${campo} directly from the client (camposFacturacionInmutables)`, async () => {
    const adminDb = client("user-1", "tenant-1", "Admin");

    await assertFails(
      updateDoc(doc(adminDb, "tenants", "tenant-1"), { [campo]: valor })
    );
  });
}

test("admin cannot write two billing-protected fields at once, even mixed with a benign field", async () => {
  const adminDb = client("user-1", "tenant-1", "Admin");

  await assertFails(
    updateDoc(doc(adminDb, "tenants", "tenant-1"), {
      nombreClub: "Tudojang Renombrado",
      sedesExtraContratadas: 3,
    })
  );
});

test("admin CAN still update a benign tenant field -- camposFacturacionInmutables does not block unrelated updates", async () => {
  const adminDb = client("user-1", "tenant-1", "Admin");

  await assertSucceeds(
    updateDoc(doc(adminDb, "tenants", "tenant-1"), { nombreClub: "Tudojang Renombrado" })
  );
});

test("SuperAdmin (acting as tenant-1's own admin) cannot bypass camposFacturacionInmutables from the client either", async () => {
  // El match /tenants/{tenantId} exige isAdmin() && currentTenantId()==tenantId para
  // TODOS los roles admin (a diferencia de otras colecciones donde SuperAdmin opera
  // cross-tenant sin esa restriccion) -- camposFacturacionInmutables() no distingue rol,
  // asi que bloquea igual. Se prueba con el propio tenant del SuperAdmin para aislar la
  // variable bajo prueba (el guard de campos), no el chequeo de tenant.
  const superAdminDb = client("master-1", "tenant-1", "SuperAdmin");

  await assertFails(
    updateDoc(doc(superAdminDb, "tenants", "tenant-1"), { sedesExtraContratadas: 2 })
  );
});

test("Cloud Function (Admin SDK) can still write the 4 billing-protected fields -- rules bypass, same mechanism the real callable uses", async () => {
  // functions/academico/capacidad.js::actualizarExtrasContratados corre con el Admin SDK
  // real (admin.firestore()), que SIEMPRE bypasea firestore.rules -- por eso este caso no
  // ejercita las reglas en si (withSecurityRulesDisabled las apaga por completo). Documenta
  // el otro lado del contrato D7: el guard de arriba bloquea SOLO al cliente, nunca al
  // Admin SDK. La cobertura de comportamiento REAL del callable (auth/rol/tenant/campo
  // valido/D8) vive en functions/academico/capacidad.test.js, contra un fake de Firestore,
  // no contra este emulador.
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "tenants", "tenant-1"),
      {
        sedeBonusOtorgada: true,
        sedeBonusOtorgadaEn: "2026-07-31T00:00:00.000Z",
        sedesExtraContratadas: 2,
        equipoTecnicoExtraContratado: 1,
      },
      { merge: true }
    );

    const snapshot = await getDoc(doc(context.firestore(), "tenants", "tenant-1"));
    assert.equal(snapshot.data().sedeBonusOtorgada, true);
    assert.equal(snapshot.data().sedesExtraContratadas, 2);
    assert.equal(snapshot.data().equipoTecnicoExtraContratado, 1);
  });
});

// =========================================================================
// SDD pricing-cupo-real (D6, design.md "Guardrail history storage"): historial diario de
// estudiantes facturables por tenant que usa functions/vigilanciaFacturacion.js para detectar
// crecimiento anomalo (o una caida sospechosa cerca del corte, señal S3) -- server-only SIN
// excepcion, a diferencia de tickets_soporte (que sí deja leer a SuperAdmin/owner). Guardar
// esto en tenants/{tenantId}/privado/facturacion (Admin read/write desde el cliente, D7)
// dejaria que el propio tenant manipule la serie que se usa para detectar SU PROPIA anomalia.
// Ningun seed de beforeEach crea facturacion_vigilancia/tenant-1 -- no hace falta: `if false`
// rechaza la lectura incluso de un documento inexistente (mismo comportamiento ya probado
// para asistente_cuotas arriba).
// =========================================================================

test("no client can read the billing growth watchdog history, not even the tenant's own admin", async () => {
  await assertFails(
    getDoc(doc(client("user-1", "tenant-1", "Admin"), "facturacion_vigilancia", "tenant-1"))
  );
});

test("SuperAdmin cannot read the billing growth watchdog history either -- unlike tickets_soporte, this collection has no read exception", async () => {
  await assertFails(
    getDoc(doc(client("master-1", "master", "SuperAdmin"), "facturacion_vigilancia", "tenant-1"))
  );
});

test("clients cannot write the billing growth watchdog history, not even the tenant's own admin", async () => {
  await assertFails(
    setDoc(doc(client("user-1", "tenant-1", "Admin"), "facturacion_vigilancia", "tenant-1"), {
      historial: [{ fecha: "2026-07-31", facturables: 70 }],
      ultimaAlertaEnviada: null,
    })
  );
});

test("Cloud Function (Admin SDK) can still read and write the watchdog history -- rules bypass, same mechanism vigilarCrecimientoFacturable uses", async () => {
  // functions/vigilanciaFacturacion.js corre con el Admin SDK real (admin.firestore()), que
  // SIEMPRE bypasea firestore.rules -- por eso este caso no ejercita las reglas en si
  // (withSecurityRulesDisabled las apaga por completo). Documenta el otro lado del contrato
  // D6: el guard de arriba bloquea SOLO al cliente, nunca al Admin SDK. La cobertura de
  // comportamiento REAL del guardrail (señales S1/S2/S3, dedupe, tope de 30) vive en
  // functions/vigilanciaFacturacion.test.js, contra un fake de Firestore, no este emulador.
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "facturacion_vigilancia", "tenant-1"), {
      historial: [{ fecha: "2026-07-31", facturables: 70 }],
      ultimaAlertaEnviada: null,
    });

    const snapshot = await getDoc(doc(context.firestore(), "facturacion_vigilancia", "tenant-1"));
    assert.deepEqual(snapshot.data().historial, [{ fecha: "2026-07-31", facturables: 70 }]);
  });
});

// =========================================================================
// SDD notificaciones-pagos (ERR-0017, Fase 0): reportes_pagos_estudiantes nunca tuvo match
// propio -- caia en el catch-all final (`allow read, write: if false`), bloqueando TODO el
// modulo de pagos reportados por Tutor/publico, lectura del propio Admin incluida. `create`
// cubre dos flujos: (a) Tutor autenticado dueño del estudiante (tutor.correo ==
// token.email) y (b) el link publico SIN login (ReportarPagoPublico.tsx), con la misma
// validacion minima ya usada para `registros_temporales` (estado de arranque fijo + tenant/
// estudiante existentes). `read`/`update` quedan exclusivos de staff (isInstructor()) del
// propio tenant -- el Tutor se entera del resultado por `historialNotificaciones`, nunca
// leyendo esta coleccion directamente.
// =========================================================================

const REPORTE_PAGO_BASE = {
  tenantId: "tenant-1",
  estudianteId: "est-hijo-pago",
  estudianteNombre: "Alejandro Tester",
  montoInformado: 120000,
  fechaReporte: "2026-08-27T00:00:00.000Z",
  comprobanteUrl: "https://storage.example.com/tenants/tenant-1/comprobantes/rep-1.png",
  estado: "Pendiente",
};

const sembrarEstudianteConTutor = async (correoTutor) => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "estudiantes", "est-hijo-pago"), {
      tenantId: "tenant-1",
      nombres: "Alejandro",
      apellidos: "Tester",
      tutor: { correo: correoTutor, nombres: "Papa", apellidos: "Tester" },
    });
  });
};

test("anonymous public link can report a payment with the minimal validation shape (estado Pendiente + tenant + estudiante existentes)", async () => {
  await sembrarEstudianteConTutor("papa-anon@test.com");
  const anonDb = environment.unauthenticatedContext().firestore();

  await assertSucceeds(
    setDoc(doc(anonDb, "reportes_pagos_estudiantes", "rep-anon-1"), REPORTE_PAGO_BASE)
  );
});

test("anonymous create is rejected when estado is not Pendiente (no puede autoaprobarse el propio reporte)", async () => {
  await sembrarEstudianteConTutor("papa-anon-2@test.com");
  const anonDb = environment.unauthenticatedContext().firestore();

  await assertFails(
    setDoc(doc(anonDb, "reportes_pagos_estudiantes", "rep-anon-2"), {
      ...REPORTE_PAGO_BASE,
      estado: "Aprobado",
    })
  );
});

test("tutor autenticado dueño del estudiante puede reportar su propio pago", async () => {
  await sembrarEstudianteConTutor("papa-tutor-owner@test.com");
  const tutorDb = client("tutor-owner-1", "tenant-1", "Tutor", { email: "papa-tutor-owner@test.com" });

  await assertSucceeds(
    setDoc(doc(tutorDb, "reportes_pagos_estudiantes", "rep-tutor-1"), REPORTE_PAGO_BASE)
  );
});

test("tutor autenticado que NO es el acudiente del estudiante no puede reportar el pago", async () => {
  await sembrarEstudianteConTutor("papa-real@test.com");
  const otroTutorDb = client("tutor-ajeno-1", "tenant-1", "Tutor", { email: "otro-tutor@test.com" });

  await assertFails(
    setDoc(doc(otroTutorDb, "reportes_pagos_estudiantes", "rep-tutor-2"), REPORTE_PAGO_BASE)
  );
});

test("staff (Admin) del tenant puede leer y actualizar un reporte de pago", async () => {
  await sembrarEstudianteConTutor("papa-staff@test.com");
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "reportes_pagos_estudiantes", "rep-staff-1"), REPORTE_PAGO_BASE);
  });

  const adminDb = client("user-1", "tenant-1", "Admin");

  const snapshot = await assertSucceeds(getDoc(doc(adminDb, "reportes_pagos_estudiantes", "rep-staff-1")));
  assert.equal(snapshot.data().estudianteNombre, "Alejandro Tester");
  await assertSucceeds(
    updateDoc(doc(adminDb, "reportes_pagos_estudiantes", "rep-staff-1"), { estado: "Aprobado" })
  );
});

// Bug real (2026-09-03): confirma la causa raiz de por que Editor/Asistente rompian la
// integridad de datos al aprobar un pago. El flujo client-side (ya reemplazado) hacia 3
// escrituras separadas: updateDoc estudiantes (permitido por isInstructor()), create finanzas
// (SOLO isAdmin() -- Editor/Asistente rechazados aca), updateDoc del reporte. El saldo quedaba
// descontado sin registro contable, y el reporte nunca se marcaba procesado. Fix real:
// functions/pagosValidacion.js (Cloud Function, Admin SDK, transaccion atomica) -- el cliente
// ya NO escribe directo a ninguna de estas 3 colecciones para aprobar/rechazar un pago. Este
// test queda como regresion permanente de POR QUE se necesitaba ese fix, no como el camino que
// el codigo real usa hoy.
test("regression: Editor writing directly to finanzas (the old client-side path) still fails -- why gestionarReportePago moved to a Cloud Function transaction", async () => {
  await sembrarEstudianteConTutor("papa-editor@test.com");
  const editorDb = client("editor-1", "tenant-1", "Editor");

  await assertSucceeds(updateDoc(doc(editorDb, "estudiantes", "est-hijo-pago"), {
    saldoDeudor: 0, estadoPago: "AlDia", historialPagos: [],
  }));

  await assertFails(setDoc(doc(editorDb, "finanzas", "mov-1"), {
    tenantId: "tenant-1", tipo: "Ingreso", categoria: "Mensualidad", monto: 120000,
    descripcion: "PAGO REPORTADO APP: Alejandro Tester", fecha: "2026-08-27", sedeId: "1",
  }));
});

test("tutor no puede leer un reporte de pago (se entera por historialNotificaciones, no por esta coleccion)", async () => {
  await sembrarEstudianteConTutor("papa-lectura@test.com");
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "reportes_pagos_estudiantes", "rep-lectura-1"), REPORTE_PAGO_BASE);
  });

  const tutorDb = client("tutor-lectura-1", "tenant-1", "Tutor", { email: "papa-lectura@test.com" });

  await assertFails(getDoc(doc(tutorDb, "reportes_pagos_estudiantes", "rep-lectura-1")));
});

// =========================================================================
// Modulo "Indicadores de Estudiante" (deteccion determinista de riesgo_desercion/
// candidato_fidelizacion, ver functions/academico/indicadoresEstudiante.js). La bitacora
// completa (create/update/delete) corre exclusivamente server-side via Admin SDK (el cron
// diario y el callable resolverHallazgoIndicador) -- ningun cliente, ni siquiera Admin,
// puede escribir esta coleccion directo: un array dentro de un doc no se puede validar
// parcialmente en Security Rules ("solo cambiaron 4 campos DENTRO de un elemento"), asi que
// permitir cualquier write dejaria reescribir fechaDeteccion/metricas de cualquier hallazgo.
// =========================================================================

const INDICADOR_BASE = {
  estudianteId: "est-indicador-1",
  tenantId: "tenant-1",
  hallazgos: [{
    id: "riesgo_desercion-2026-09-01",
    tipo: "riesgo_desercion",
    fechaDeteccion: "2026-09-01T06:00:00.000Z",
    fechaActualizacion: "2026-09-01T06:00:00.000Z",
    severidad: "media",
    metricas: { porcentajeAsistencia4Semanas: 0.4, clasesEsperadas4Semanas: 10, tardanzas2Semanas: 1 },
    resuelto: false,
  }],
  ultimaEvaluacion: "2026-09-01T06:00:00.000Z",
};

const sembrarIndicador = async (tenantId, estudianteId, datos = INDICADOR_BASE) => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), "tenants", tenantId, "indicadoresEstudiante", estudianteId),
      datos
    );
  });
};

test("staff (Admin) del propio tenant puede leer un indicador de estudiante", async () => {
  await sembrarIndicador("tenant-1", "est-indicador-1");
  const adminDb = client("user-1", "tenant-1", "Admin");

  const snapshot = await assertSucceeds(
    getDoc(doc(adminDb, "tenants", "tenant-1", "indicadoresEstudiante", "est-indicador-1"))
  );
  assert.equal(snapshot.data().hallazgos[0].tipo, "riesgo_desercion");
});

test("staff de OTRO tenant no puede leer el indicador (aislamiento por tenant)", async () => {
  await sembrarIndicador("tenant-1", "est-indicador-1");
  const adminOtroTenant = client("user-2", "tenant-2", "Admin");

  await assertFails(
    getDoc(doc(adminOtroTenant, "tenants", "tenant-1", "indicadoresEstudiante", "est-indicador-1"))
  );
});

test("Tutor no puede leer indicadores de estudiante (es informacion interna para staff, no para consultores)", async () => {
  await sembrarIndicador("tenant-1", "est-indicador-1");
  const tutorDb = client("tutor-1", "tenant-1", "Tutor");

  await assertFails(
    getDoc(doc(tutorDb, "tenants", "tenant-1", "indicadoresEstudiante", "est-indicador-1"))
  );
});

test("ni siquiera Admin puede crear/actualizar/borrar un indicador directo desde el cliente -- solo el cron/callable (Admin SDK)", async () => {
  const adminDb = client("user-1", "tenant-1", "Admin");

  await assertFails(
    setDoc(doc(adminDb, "tenants", "tenant-1", "indicadoresEstudiante", "est-indicador-nuevo"), INDICADOR_BASE)
  );

  await sembrarIndicador("tenant-1", "est-indicador-1");
  await assertFails(
    updateDoc(doc(adminDb, "tenants", "tenant-1", "indicadoresEstudiante", "est-indicador-1"), {
      ultimaEvaluacion: "2026-09-02T06:00:00.000Z",
    })
  );
  await assertFails(
    deleteDoc(doc(adminDb, "tenants", "tenant-1", "indicadoresEstudiante", "est-indicador-1"))
  );
});
