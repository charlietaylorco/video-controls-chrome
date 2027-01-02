// Only the player origin loads third-party JavaScript. It has no Durable
// Object binding, account cookies, session, encryption keys or library access.
export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    const local=['localhost','127.0.0.1'].includes(url.hostname);
    if (!local && !/^watchlater-player\.[a-z0-9-]+\.workers\.dev$/.test(url.hostname))
      return new Response(null,{status:404});
    if (request.method!=='GET'||!['/','/watch-session.js','/player.js'].includes(url.pathname))
      return new Response(null,{status:404});
    const app=local?(url.protocol==='https:'?'https://127.0.0.1:8799':'http://127.0.0.1:8797'):
      url.origin.replace('watchlater-player.','watchlater-library.');
    if (url.pathname==='/') url.pathname='/index.html';
    url.search='';
    const body=await env.ASSETS.fetch(new Request(url));
    const headers=new Headers(body.headers);
    headers.set('Referrer-Policy','strict-origin-when-cross-origin');
    headers.set('Content-Security-Policy',"default-src 'none'; script-src 'self' https://www.youtube.com https://s.ytimg.com; style-src 'unsafe-inline'; frame-src https://www.youtube.com; img-src https://i.ytimg.com; base-uri 'none'; form-action 'none'; frame-ancestors "+app);
    headers.set('X-Content-Type-Options','nosniff');
    headers.set('Cache-Control','no-cache');
    return new Response(body.body,{headers,status:body.status});
  }
};
