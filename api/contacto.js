// Formulario de contacto de lumsto.com.
// La página sigue en GitHub Pages; este proyecto de Vercel (lumsto-web) solo recibe los envíos.
// Recibe nombre, mail, empresa y mensaje, y manda un aviso a contacto@lumsto.com por Resend
// (desde mail.lumsto.app, el mismo dominio que usa la app). No guarda nada.
//
// Variables en Vercel (proyecto lumsto-web):
//   RESEND_API_KEY   clave de Resend solo para mandar, limitada al dominio mail.lumsto.app
//   CONTACTO_PARA    a quién llega el aviso (por defecto contacto@lumsto.com)
//   CONTACTO_DESDE   remitente (por defecto "Web de Lumsto <web@mail.lumsto.app>")
//
// Cuidado: el plan gratis de Resend tiene un tope diario que comparte con los mails de ingreso
// de Auth0. Por eso hay trampa para robots, límite por dirección y una regla del firewall de
// Vercel para /api/contacto.

const LIMITE_POR_IP = 5; // envíos por hora y por dirección, en cada instancia
const porIp = new Map();

// Solo se aceptan envíos desde la página de Lumsto.
const ORIGENES = new Set(['https://lumsto.com', 'https://www.lumsto.com']);
if (process.env.CONTACTO_ORIGEN_PRUEBA) ORIGENES.add(process.env.CONTACTO_ORIGEN_PRUEBA);

function cabeceras(origen) {
  const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (ORIGENES.has(origen)) {
    h['Access-Control-Allow-Origin'] = origen;
    h['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function responder(estado, cuerpo, origen) {
  return new Response(JSON.stringify(cuerpo), { status: estado, headers: cabeceras(origen) });
}

// Reglas de cada campo. Son las mismas que revisa la página (index.html): si cambian acá, cambiarlas allá.
function esMail(v) {
  const m = /^([A-Za-z0-9._%+-]+)@((?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24})$/.exec(v);
  if (!m || v.length > 200) return false;
  const local = m[1];
  return local.length <= 64 && !local.startsWith('.') && !local.endsWith('.') && !local.includes('..');
}

function revisar({ nombre, email, empresa, whatsapp, codigo, pais, mensaje }) {
  if (!nombre) return 'Escribe tu nombre.';
  if (!/^[\p{L}][\p{L}\p{M}' .-]*$/u.test(nombre) || (nombre.match(/\p{L}/gu) || []).length < 2) return 'Escribe tu nombre solo con letras.';
  if (!email) return 'Escribe tu mail.';
  if (!esMail(email)) return 'Escribe un mail válido, por ejemplo nombre@empresa.com.';
  if (empresa && (empresa.length < 2 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,&'()\/+-]*$/u.test(empresa))) return 'Revisa el nombre de la empresa: letras, números y signos comunes.';
  if (whatsapp) {
    if (!/^\+[1-9][0-9]{0,3}$/.test(codigo) || !/^[A-Z]{2}$/.test(pais)) return 'Elige el país del número de WhatsApp.';
    if (!/^[0-9 ()-]+$/.test(whatsapp)) return 'Escribe solo números, sin el código del país.';
    const digitos = whatsapp.replace(/\D/g, '');
    if (digitos.length < 6 || codigo.length - 1 + digitos.length > 15) return 'Revisa el número: parece incompleto o demasiado largo.';
  }
  if (mensaje.length > 2000) return 'El mensaje puede tener hasta 2000 caracteres.';
  return '';
}

// Link para abrir el chat. Saca el 0 de larga distancia y, en Argentina, agrega el 9 de los celulares.
function linkWhatsapp(codigo, numero, pais) {
  let d = numero.replace(/\D/g, '').replace(/^0+/, '');
  if (pais === 'AR' && !d.startsWith('9')) d = `9${d}`;
  return `https://wa.me/${codigo.slice(1)}${d}`;
}

export function OPTIONS(request) {
  return new Response(null, { status: 204, headers: cabeceras(request.headers.get('origin') || '') });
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
  const origen = request.headers.get('origin') || '';
  if (!ORIGENES.has(origen)) {
    return responder(403, { error: 'No pudimos enviar tus datos.' }, origen);
  }

  const texto = await request.text();
  if (texto.length > 10_000) return responder(413, { error: 'El mensaje es demasiado largo.' }, origen);

  let datos;
  try {
    datos = JSON.parse(texto);
  } catch {
    return responder(400, { error: 'No pudimos enviar tus datos.' }, origen);
  }

  // Robots: completan el campo oculto o envían en menos de 3 segundos (o con una página de hace más de un día). Se les contesta que
  // salió bien, para que no insistan, pero no se manda nada.
  const cargada = Number(datos.t);
  const espera = Date.now() - cargada;
  if (limpiar(datos.sitio, 200) !== '' || !cargada || espera < 3000 || espera > 86_400_000) {
    return responder(200, { ok: true }, origen);
  }

  const nombre = unaLinea(limpiar(datos.nombre, 100));
  const email = unaLinea(limpiar(datos.email, 200));
  const empresa = unaLinea(limpiar(datos.empresa, 150));
  const whatsapp = unaLinea(limpiar(datos.whatsapp, 20));
  const codigo = unaLinea(limpiar(datos.codigo, 5));
  const pais = unaLinea(limpiar(datos.pais, 2));
  const mensaje = limpiar(datos.mensaje, 2000);

  const error = revisar({ nombre, email, empresa, whatsapp, codigo, pais, mensaje });
  if (error) return responder(400, { error }, origen);

  const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'sin-ip';
  if (superaLimite(ip)) {
    return responder(429, { error: 'Ya recibimos varios envíos desde tu conexión. Prueba más tarde o escríbenos a contacto@lumsto.com.' }, origen);
  }

  const clave = process.env.RESEND_API_KEY;
  if (!clave) {
    console.error('Falta RESEND_API_KEY');
    return responder(500, { error: 'No pudimos enviar tus datos. Escríbenos a contacto@lumsto.com.' }, origen);
  }

  const cuerpo = [
    'Alguien dejó sus datos en lumsto.com:',
    '',
    `Nombre: ${nombre}`,
    `Mail: ${email}`,
    `WhatsApp: ${whatsapp ? `${codigo} ${whatsapp} (${pais}) · ${linkWhatsapp(codigo, whatsapp, pais)}` : '(no lo puso)'}`,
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
      to: [process.env.CONTACTO_PARA || 'contacto@lumsto.com'],
      reply_to: email,
      subject: `Contacto desde lumsto.com: ${nombre}${empresa ? ` (${empresa})` : ''}`,
      text: cuerpo,
    }),
  });

  if (!r.ok) {
    console.error('Resend respondió', r.status, await r.text().catch(() => ''));
    return responder(502, { error: 'No pudimos enviar tus datos. Prueba de nuevo o escríbenos a contacto@lumsto.com.' }, origen);
  }

  return responder(200, { ok: true }, origen);
}
