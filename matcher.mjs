import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('./client.html', import.meta.url));
const nodes = [3001, 3002, 3003].slice(0, Number(process.argv[2] || 3)).map(port => ({
    port,
    online: false,
    active: new Set(), // activeなroomをsetで保持
    pending: new Map(), //そのroomを予約している数も保持したい
}));

async function refresh(node) {
    try {
        const res = await fetch(`http://127.0.0.1:${node.port}/health`, { signal: AbortSignal.timeout(700) });
        const data = await res.json();

        if (!res.ok || data.port !== node.port || !Array.isArray(data.roomIds)) {
            throw Error();
        }

        node.active = new Set(data.roomIds);

        for (const [id, until] of node.pending){
            if (node.active.has(id) || until <= Date.now()) {
                node.pending.delete(id);
            }
        }
        node.online = true;
    }
    catch {

        node.online = false;
    }
}

async function poll() {
    await Promise.all(nodes.map(refresh));
    setTimeout(poll,1000);
}
await poll();

function load(node) {
    return node.active.size + node.pending.size;
}
function assign(id) {
    // 既存の部屋は同じサーバーへ．停止時の二重作成も防ぐ．
    const owner = nodes.find(n => n.active.has(id) || n.pending.has(id));
    if (owner) return owner.online ? owner : null;

    // 選択と予約の間に await を挟まず，同時リクエストにも予約を反映する．
    const best = nodes.filter(n => n.online).sort((a,b) => load(a)-load(b))[0];
    if (best) best.pending.set(id,Date.now()+10000);
    return best;
}

createServer((req,res) => {
    const url = new URL(req.url,'http://127.0.0.1');
    const json = (code,data) => {
        res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});
        res.end(JSON.stringify(data));
    };
    if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
        return res.end(html);
    }
    if (req.method === 'GET' && url.pathname === '/health') {
        return json(200,nodes.map(n => ({port:n.port,online:n.online,
            rooms:n.active.size,pending:n.pending.size})));
    }
    if (req.method === 'POST' && url.pathname === '/match') {
        const id = url.searchParams.get('room')?.trim();
        if (!id || id.length > 64) return json(400,{error:'Invalid room'});
        const node = assign(id);
        if (!node) return json(503,{error:'Server unavailable'});
        return json(200,{port:node.port});
    }
    json(404,{error:'Not found'});
}).listen(3000,'127.0.0.1',()=>console.log('Matcher http://127.0.0.1:3000'));
