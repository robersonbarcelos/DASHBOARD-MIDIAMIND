// MidiaMind — guarda de autenticação (Supabase Auth).
//
// Incluir em TODAS as páginas protegidas, ANTES dos scripts que carregam
// dados, junto com o supabase-js:
//
//   <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js"></script>
//   <script src="/auth-guard.js"></script>
//
// Como funciona:
//  - Lê a sessão de forma síncrona do localStorage (onde o supabase-js a
//    guarda) e, se não houver token válido, redireciona para /login.html
//    ANTES de qualquer fetch de dados rodar.
//  - Expõe window.MidiaAuth.getToken(), usado pelas funções headers() das
//    páginas para enviar o JWT do usuário como Authorization: Bearer. É
//    isso que faz o RLS (só authenticated) liberar a leitura/escrita.
//  - Em segundo plano valida/atualiza a sessão com o supabase-js e envolve
//    o fetch para redirecionar ao login quando o Supabase responder 401.
//  - Páginas públicas (aprovar.html e relatorio.html) NÃO incluem este arquivo.
//
// A chave publicável abaixo já é pública (está no HTML do site desde o dia 1);
// ela só identifica o projeto. O acesso aos dados vem do JWT do usuário.
(function () {
  var SUPABASE_URL = "https://pgqpdjtandledmrgmych.supabase.co";
  var SUPABASE_PUBLISHABLE_KEY = "sb_publishable_tFx7JYCHVE138hba9Qq4sQ_4RPnJLVv";
  var PROJECT_REF = "pgqpdjtandledmrgmych";
  var STORAGE_KEY = "sb-" + PROJECT_REF + "-auth-token";

  var auth = { token: null, email: null, user: null, client: null };

  function readStoredSession() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      var session = data.currentSession || data.session || data;
      if (!session || !session.access_token) return null;
      return session;
    } catch (e) {
      return null;
    }
  }

  function showPage() {
    document.documentElement.style.visibility = "";
    window.__midiaGuardOk = true;
  }

  function goLogin() {
    var next = location.pathname + location.search;
    location.replace("/login.html?next=" + encodeURIComponent(next));
  }

  // 1) Checagem síncrona: sem ela a página carregaria dados antes do redirect.
  var session = readStoredSession();
  var nowSec = Math.floor(Date.now() / 1000);
  var tokenExpired = !session || !session.expires_at || session.expires_at <= nowSec + 30;

  if (!session) {
    goLogin();
    return;
  }
  auth.token = session.access_token;
  auth.user = session.user || null;
  auth.email = (session.user && session.user.email) || null;

  window.MidiaAuth = {
    getToken: function () { return auth.token; },
    getEmail: function () { return auth.email; },
    getUser: function () { return auth.user; },
    signOut: function () {
      try {
        if (auth.client) auth.client.auth.signOut();
      } catch (e) { /* segue para o login mesmo assim */ }
      try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
      location.replace("/login.html");
    },
  };

  window.authHeaders = function (extra) {
    var h = {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: "Bearer " + (auth.token || SUPABASE_PUBLISHABLE_KEY),
      "Content-Type": "application/json",
    };
    if (extra) {
      for (var k in extra) h[k] = extra[k];
    }
    return h;
  };

  // 2) Mostra a página: o token existe (ainda que possa estar expirado).
  showPage();

  // 3) Em segundo plano: valida/atualiza a sessão com o supabase-js.
  //    Se o token estiver expirado, o refresh automático renova; se a
  //    sessão não existir mais, volta para o login.
  function refreshInBackground() {
    try {
      if (!window.supabase || !window.supabase.createClient) return;
      auth.client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
      auth.client.auth.getSession().then(function (res) {
        var s = res && res.data && res.data.session;
        if (!s) {
          goLogin();
          return;
        }
        auth.token = s.access_token;
        auth.user = s.user || auth.user;
        auth.email = (s.user && s.user.email) || auth.email;
        var btn = document.getElementById("btnSair");
        if (btn && auth.email) btn.title = "Sair (" + auth.email + ")";
      }).catch(function () { /* mantém o token do localStorage */ });
    } catch (e) { /* mantém o token do localStorage */ }
  }
  if (tokenExpired) {
    // Token expirado: tenta renovar antes de qualquer fetch falhar.
    refreshInBackground();
  } else if (document.readyState === "complete") {
    refreshInBackground();
  } else {
    window.addEventListener("load", refreshInBackground);
  }

  // 4) Se algum fetch ao Supabase responder 401 (sessão expirada no meio
  //    do uso), volta para o login em vez de mostrar erro técnico.
  try {
    var nativeFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      return nativeFetch(input, init).then(function (resp) {
        var url = "";
        try { url = typeof input === "string" ? input : input.url; } catch (e) {}
        if (resp && resp.status === 401 && url.indexOf("supabase.co") !== -1) {
          goLogin();
        }
        return resp;
      });
    };
  } catch (e) { /* sem o wrapper, a página segue funcionando */ }
})();
