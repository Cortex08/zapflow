(function(){
  var overlay = document.getElementById('modal-cadastro');
  var form = document.getElementById('form-cadastro');
  var erro = document.getElementById('cadastro-erro');
  var btn = document.getElementById('cadastro-btn');
  var formWrap = document.getElementById('cadastro-form-wrap');
  var sucesso = document.getElementById('cadastro-sucesso');

  function abrir(){ overlay.classList.add('aberto'); erro.classList.remove('mostra'); }
  function fechar(){ overlay.classList.remove('aberto'); }

  document.querySelectorAll('[data-abrir-cadastro]').forEach(function(el){ el.addEventListener('click', abrir); });
  document.querySelectorAll('[data-fechar-cadastro]').forEach(function(el){ el.addEventListener('click', fechar); });
  overlay.addEventListener('click', function(e){ if (e.target === overlay) fechar(); });

  // "Entrar": cada empresa tem seu próprio endereço (subdomínio) — aqui só perguntamos
  // qual é e mandamos pra lá; o login de verdade mora no subdomínio de cada uma, nunca aqui
  // no domínio principal (que é só a vitrine pública).
  var overlayE = document.getElementById('modal-entrar');
  var formE = document.getElementById('form-entrar');
  var erroE = document.getElementById('entrar-erro');
  function abrirE(e){ if (e) e.preventDefault(); overlayE.classList.add('aberto'); erroE.classList.remove('mostra'); }
  function fecharE(){ overlayE.classList.remove('aberto'); }
  document.querySelectorAll('[data-abrir-entrar]').forEach(function(el){ el.addEventListener('click', abrirE); });
  document.querySelectorAll('[data-fechar-entrar]').forEach(function(el){ el.addEventListener('click', fecharE); });
  overlayE.addEventListener('click', function(e){ if (e.target === overlayE) fecharE(); });
  formE.addEventListener('submit', function(e){
    e.preventDefault();
    var slug = document.getElementById('e_slug').value.trim().toLowerCase().replace(/^https?:\/\//, '').split('.')[0].replace(/[^a-z0-9-]/g, '');
    if (!slug) { erroE.textContent = 'Digite o endereço da sua empresa.'; erroE.classList.add('mostra'); return; }
    window.location.href = 'https://' + slug + '.meuzapflow.tech/';
  });

  form.addEventListener('submit', function(e){
    e.preventDefault();
    erro.classList.remove('mostra');
    btn.disabled = true; btn.textContent = 'Criando...';
    fetch('/api/empresas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        empresa: document.getElementById('c_empresa').value.trim(),
        email: document.getElementById('c_email').value.trim(),
        senha: document.getElementById('c_senha').value
      })
    }).then(function(r){ return r.json().then(function(d){ return { ok: r.ok, data: d }; }); })
      .then(function(res){
        if (!res.ok || !res.data || !res.data.ok) throw new Error((res.data && res.data.error) || 'Não foi possível criar a conta. Tente de novo.');
        formWrap.style.display = 'none';
        sucesso.classList.add('mostra');
        document.getElementById('cadastro-dominio').textContent = res.data.dominio;
        document.getElementById('cadastro-ir').href = res.data.url;
      })
      .catch(function(e){ erro.textContent = e.message; erro.classList.add('mostra'); })
      .finally(function(){ btn.disabled = false; btn.textContent = 'Criar minha conta'; });
  });
})();
