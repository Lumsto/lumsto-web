// Formulario de contacto de lumsto.com.
// Recibe nombre, mail, empresa y mensaje, y manda un aviso a soporte@lumsto.com por Resend
// (desde mail.lumsto.app, el mismo dominio que usa la app). No guarda nada.
//
// Variables en Vercel (proyecto lumsto-web):
//   RESEND_API_KEY   clave de Resend solo para mandar, limitada al dominio mail.lumsto.app
//   CONTACTO_PARA    a quién llega el aviso (por defecto soporte@lumsto.com)
//   CONTACTO_DESDE   remitente (por defecto "Web de Lumsto <web@mail.lumsto.app>")
//
// Cuidado: el plan gratis de Resend tiene un tope diario que comparte con los mails de ingreso
// de Auth0. Por eso hay trampa para robots, límite por dirección y una regla del firewall de
// Vercel para /api/contacto.

const LIMITE_POR_IP = 5; // envíos por hora y por dirección, en cada instancia
const porIp = new Map();

function responder(estado, cuerpo) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function limpiar(valor, largo) {
  return String(valor ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, largo);
}

function unaLinea(valor) {
  return valor.replace(/[\r\n]+/g, ' ');
}

function superaLimite(ip) {
  const ahora = Date.now();
  const recientes = (porIp.get(ip) || []).filter((t) => ahora - t < 3600_000);
  recientes.push(ahora);
  porIp.set(ip, recientes);
  if (porIp.size > 5000) porIp.clear();
  return recientes.length > LIMITE_POR_IP;
}

export async function POST(request) {
  // Solo desde la propia página.
  const origen = request.headers.get('origin');
  const host = request.headers.get('host');
  if (!origen || !host || new URL(origen).host !== host) {
    return responder(403, { error: 'No pudimos enviar tus datos.' });
  }

  const texto = await request.text();
  if (texto.length > 10_000) return responder(413, { error: 'El mensaje es demasiado largo.' });

  let datos;
  try {
    datos = JSON.parse(texto);
  } catch {
    return responder(400, { error: 'No pudimos enviar tus datos.' });
  }

  // Robots: completan el campo oculto o envían en menos de 3 segundos (o con una página de hace más de un día). Se les contesta que
  // salió bien, para que no insistan, pero no se manda nada.
  const cargada = Number(datos.t);
  const espera = Date.now() - cargada;
  if (limpiar(datos.sitio, 200) !== '' || !cargada || espera < 3000 || espera > 86_400_000) {
    return responder(200, { ok: true });
  }

  const nombre = unaLinea(limpiar(datos.nombre, 100));
  const email = unaLinea(limpiar(datos.email, 200));
  const empresa = unaLinea(limpiar(datos.empresa, 150));
  const mensaje = limpiar(datos.mensaje, 2000);

  if (!nombre || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return responder(400, { error: 'Completa tu nombre y un mail válido.' });
  }

  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'sin-ip';
  if (superaLimite(ip)) {
    return responder(429, { error: 'Ya recibimos varios envíos desde tu conexión. Prueba más tarde o escríbenos a soporte@lumsto.com.' });
  }

  const clave = process.env.RESEND_API_KEY;
  if (!clave) {
    console.error('Falta RESEND_API_KEY');
    return responder(500, { error: 'No pudimos enviar tus datos. Escríbenos a soporte@lumsto.com.' });
  }

  const cuerpo = [
    'Alguien dejó sus datos en lumsto.com:',
    '',
    `Nombre: ${nombre}`,
    `Mail: ${email}`,
    `Empresa: ${empresa || '(no la puso)'}`,
    '',
    'Mensaje:',
    mensaje || '(no escribió mensaje)',
    '',
    'Para contestarle, responde este mail.',
  ].join('\n');

  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${clave}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.CONTACTO_DESDE || 'Web de Lumsto <web@mail.lumsto.app>',
      to: [process.env.CONTACTO_PARA || 'soporte@lumsto.com'],
      reply_to: email,
      subject: `Contacto desde lumsto.com: ${nombre}${empresa ? ` (${empresa})` : ''}`,
      text: cuerpo,
    }),
  });

  if (!r.ok) {
    console.error('Resend respondió', r.status, await r.text().catch(() => ''));
    return responder(502, { error: 'No pudimos enviar tus datos. Prueba de nuevo o escríbenos a soporte@lumsto.com.' });
  }

  return responder(200, { ok: true });
}
