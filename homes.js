// Homes for real (non-sample) data. Each has: kind, manage (may edit items and prices), save(col, id, doc|null), photo(blob) -> reference.
// `on` receives: data(state), error(message), status(online)
const toBlob = url => { const [h, b] = url.split(','), s = atob(b), u = Uint8Array.from(s, c => c.charCodeAt(0)); return new Blob([u], { type: /:(.*?);/.exec(h)[1] }); };
const photoSrc = ref => !ref ? '' : ref.startsWith('data:image/') ? ref
  : ref.startsWith('asset:') ? '/_blob/' + encodeURIComponent(ref.slice(6))
  : ref.startsWith('sb:') ? `${CONFIG.supabaseUrl}/storage/v1/object/public/photos/${ref.slice(3).split('/').map(encodeURIComponent).join('/')}` : '';

// Inside a Claude artifact: its shared database. Resolves null when it can't be used here.
async function artifactHome(on) {
  const [db, assets, user] = await Promise.all(['db', 'assets', 'user'].map(n => claude.use(n).catch(() => null)));
  if (!db) return null;
  const S = blank(), ready = new Set();
  const canEdit = user ? await Promise.resolve(user.canEdit()).catch(() => null) : null;
  for (const c of COLS) db.collection(c).limit(1000).onSnapshot(s => {
    S[c] = Object.fromEntries(s.docs.map(d => [d.id, d.data()]));
    if (!s.metadata.fromCache) ready.add(c);
    if (ready.size === COLS.length) on.data(S);
  }, e => on.error('The shared data stopped updating. Reload the page to reconnect.'));
  return {
    kind: 'shared', manage: canEdit !== false, S,
    save: (c, id, doc) => doc ? db.doc(`${c}/${id}`).set(doc) : db.doc(`${c}/${id}`).delete(),
    photo: async b => { if (!assets) throw new Error('Photos can only be added by an editor of this page.'); return 'asset:' + (await assets.upload(b)).id; }
  };
}

// Hosted anywhere else: Supabase, one login per person, one or more schools per login.
const Cloud = (() => {
  const on = !self.claude?.use && typeof supabase !== 'undefined' && CONFIG.supabaseUrl;
  const sb = on ? supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey) : null;
  const must = ({ data, error }) => { if (error) throw error; return data; };
  return {
    sb,
    async me() { return sb ? (await sb.auth.getSession()).data.session?.user || null : null; },
    async schools() {
      const me = await this.me(); if (!me) return [];
      return must(await sb.from('members').select('school_id, role, name, schools(name)').eq('user_id', me.id)).map(m => ({ id: m.school_id, role: m.role, me: m.name, name: m.schools.name }));
    },
    signIn: async (email, password) => must(await sb.auth.signInWithPassword({ email, password })),
    signOut: () => sb.auth.signOut({ scope: 'local' }),
    async signUp(kind, code, email, password) {
      const r = await fetch(CONFIG.supabaseUrl + '/functions/v1/signup', { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey }, body: JSON.stringify({ kind, code, email, password }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not create the login. Try again.');
      return this.signIn(email, password);
    },
    join: async (code, name) => must(await sb.rpc('join_school', { join_code: code, my_name: name })),
    create: async (code, school, name) => must(await sb.rpc('create_school', { setup_code: code, school_name: school, my_name: name })),
    people: async id => must(await sb.from('members').select('user_id, role, name').eq('school_id', id).order('joined_at')),
    code: async id => must(await sb.from('join_codes').select('code').eq('school_id', id).maybeSingle())?.code,
    newCode: async id => must(await sb.rpc('new_join_code', { school: id })),
    setMember: async (id, person, role) => must(await sb.rpc('set_member', { school: id, person, new_role: role })),

    async open(school, on) {
      const S = blank(); let last = '1970-01-01T00:00:00Z', channel, closed = false;
      const put = r => { if (r.body) S[r.col][r.id] = r.body; else delete S[r.col][r.id]; if (r.updated_at > last) last = r.updated_at; };
      // Everything changed since the last row seen, with overlap for writes that committed out of order
      const pull = async () => {
        const since = new Date(Date.parse(last) - 15e3).toISOString();
        for (let n = 0; ; n += 500) {
          const rows = must(await sb.from('docs').select('col, id, body, updated_at').eq('school_id', school.id).gte('updated_at', since).order('updated_at').order('col').order('id').range(n, n + 499));
          rows.forEach(put);
          if (rows.length < 500) break;
        }
        if (!closed) on.data(S);
      };
      await pull();
      const again = () => pull().then(() => on.status(true), () => on.status(false));
      channel = sb.channel('school-' + school.id)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'docs', filter: 'school_id=eq.' + school.id }, m => {
          if (!m.new?.col || closed) return;
          if (m.errors || m.new.body === undefined) return again(); // too large to stream: fetch it instead
          put(m.new); on.data(S);
        }).subscribe(s => { if (!closed) s === 'SUBSCRIBED' ? again() : on.status(false); });
      const wake = () => { if (!document.hidden) again(); };
      document.addEventListener('visibilitychange', wake); addEventListener('online', wake);
      return {
        kind: 'school', manage: school.role === 'manager', school, S,
        save: async (col, id, body) => must(await sb.from('docs').upsert({ school_id: school.id, col, id, body })),
        photo: async b => { const p = `${school.id}/${crypto.randomUUID()}.jpg`; must(await sb.storage.from('photos').upload(p, b, { contentType: 'image/jpeg', cacheControl: '31536000' })); return 'sb:' + p; },
        close() { closed = true; sb.removeChannel(channel); document.removeEventListener('visibilitychange', wake); removeEventListener('online', wake); }
      };
    }
  };
})();
