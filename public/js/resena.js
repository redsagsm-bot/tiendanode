'use strict';
document.addEventListener('DOMContentLoaded', async () => {
  const app = document.getElementById('review-app');
  const token = new URLSearchParams(location.search).get('t') || '';
  const el = (tag, attrs, ...children) => {
    const node = document.createElement(tag);
    if (attrs) for (const [k,v] of Object.entries(attrs)) {
      if (k === 'text') node.textContent = v;
      else if (k === 'class') node.className = v;
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2),v);
      else if (v !== undefined && v !== null) node.setAttribute(k,String(v));
    }
    for (const child of children.flat()) if (child) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    return node;
  };
  const message = (text, kind='notice') => el('p',{class:kind,text});
  if (!token || token.length < 30) { app.replaceChildren(el('h1',{text:'Invitación no válida'}),message('Abre el enlace completo que recibiste en el correo de tu pedido.')); return; }
  try {
    const check = await App.api('/api/resenas/validar?t='+encodeURIComponent(token));
    if (!check.valid) throw new Error('La invitación no es válida.');
    const name = el('input',{name:'name',required:'',maxlength:'80',autocomplete:'name'});
    const rating = el('select',{name:'rating',required:''},...[
      ['5','5 estrellas — Excelente'],['4','4 estrellas — Muy bueno'],['3','3 estrellas — Bueno'],['2','2 estrellas — Regular'],['1','1 estrella — Malo']
    ].map(([v,t])=>el('option',{value:v,text:t})));
    const title = el('input',{name:'title',maxlength:'100',placeholder:'Resumen (opcional)'});
    const body = el('textarea',{name:'body',required:'',minlength:'10',maxlength:'1500',rows:'6',placeholder:'Cuéntanos cómo fue tu experiencia con este producto.'});
    const status = el('div',{role:'status'});
    const form = el('form',{onsubmit:async(e)=>{
      e.preventDefault();
      const submit=form.querySelector('button[type=submit]'); submit.disabled=true; status.textContent='Enviando opinión…';
      try {
        const result=await App.api('/api/resenas',{method:'POST',body:{token,name:name.value.trim(),rating:Number(rating.value),title:title.value.trim(),body:body.value.trim()}});
        app.replaceChildren(el('h1',{text:'¡Gracias por tu opinión!'}),message(result.message || 'Tu reseña quedó pendiente de revisión.','notice ok'),el('a',{href:'/productos.html',text:'Volver a la tienda'}));
      } catch(err) { status.textContent=err.message; submit.disabled=false; }
    }},el('div',{class:'field'},el('label',{text:'Producto'},el('p',{text:check.productName})),
      el('div',{class:'field'},el('label',{text:'Tu nombre'},name)),
      el('div',{class:'field'},el('label',{text:'Calificación'},rating)),
      el('div',{class:'field'},el('label',{text:'Título'},title)),
      el('div',{class:'field'},el('label',{text:'Tu opinión'},body)),
      message('Tu opinión será revisada antes de publicarse. No incluyas datos personales, códigos QR, PIN ni contraseñas.'),
      status,el('button',{class:'btn',type:'submit',text:'Enviar opinión'})));
    app.replaceChildren(el('h1',{text:'Comparte tu opinión'}),message('Compra verificada: '+check.productName,'notice ok'),form);
  } catch(err) {
    app.replaceChildren(el('h1',{text:'No podemos validar esta invitación'}),message(err.message || 'El enlace pudo caducar o ya fue utilizado.'),el('a',{href:'/productos.html',text:'Volver a la tienda'}));
  }
});