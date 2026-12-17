import { readFileSync } from 'node:fs'; //Sync は 「同期」という意味．ファイルを読み終えてから次の行に進む
import { createServer } from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';
import { performance } from 'node:perf_hooks';

const PORT = Number(process.env.PORT || 3001);
const clientHtml = readFileSync(new URL('./client.html', import.meta.url)); //import.meta.url 実行中のserver.mjs自身のurl

const httpServer = createServer((request, response) => { //httpリクエストが届くたびに呼ばれる
    if (request.method === 'GET' && request.url === '/') {
        response.writeHead(200, { 'content-Type': 'text/html; charset=utf-8' });
        response.end(clientHtml);
        return;
    }
    if (request.method === 'GET' && request.url === '/health') {
        response.writeHead(200, { 'content-Type': 'application/json' });
        response.end(JSON.stringify({
            status: 'ok',
            port: PORT,
            rooms: rooms.size,
            players: webSockets.clients.size,
            roomIds: [...rooms.keys()]
        }));
        return;
    }

    response.writeHead(404);
    response.end();
});

const webSockets = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: 4096,
});

const rooms = new Map();

const players = new Map();
let nextPlayerId = 1;

function broadcastRoomState(members) {
    const positions = [];

    for (const member of members) {
        const player = players.get(member);
        positions.push({ id: player.id, x: player.x });
    }

    const update = JSON.stringify({
        type: 'state',
        phase: members.size === 2 ? 'playing' : 'waiting',
        players: positions,
    });

    for (const member of members) {
        if (member.readyState === WebSocket.OPEN) {
            member.send(update);
        }
    }
}
webSockets.on('connection', (socket) => {
    let roomId = null;
    socket.on('error', (error) => console.error(error.message));
    // console.log('client connected:', webSockets.clients.size); //size 接続数
    // socket.on('error', (error) => console.error(error.message));

    socket.on('message', (data, isBinary) => {
        if (isBinary) return; //バイナリとして贈られたメッセージは排除 isBinary は true or false

        let message;
        try {
            message = JSON.parse(data.toString());
        } catch {
            return; // JSONとして認めなければ，今回の処理を終える
        }
        if (!message || typeof message !== 'object') return; //objectではない -> 文字列，数値，真偽値などのときにtrueに

        if (message.type == 'join') { //null のまま type を読むとエラーになる
            if (roomId !== null) return; //今回は一接続につき，一部屋
            if (typeof message.roomId !== 'string' || !message.roomId.trim()) return; //文字列でない場合，または trim した結果空白である場合


            const requestedRoom = message.roomId.trim();
            if (!rooms.has(requestedRoom)) {
                rooms.set(requestedRoom, new Set());
            }
            const members = rooms.get(requestedRoom);
            if (members.size >= 2) {
                socket.send(JSON.stringify({ type: 'error', text: '部屋が満員です'}));
                return;
            }
            members.add(socket);
            const player = {
                id: nextPlayerId,
                x: members.size === 1 ? 2 : 8,
                direction: 0,
            };
            nextPlayerId += 1;
            players.set(socket, player);

            roomId = requestedRoom;
            socket.send(JSON.stringify({ 
                type: 'joined', 
                roomId,
                playerId: player.id,
                x: player.x,
            })); //socket.send(...) と書くと，その接続の相手にメッセージを送れます．

            broadcastRoomState(members);

            return;

        }

        if (message.type === 'input') {
            const player = players.get(socket);
            if (!player) return;

            const members = rooms.get(roomId);
            if(members.size !== 2) return;

            const direction = message.direction;
            if (direction !== -1 && direction !== 0 && direction !== 1) return;

            player.direction = direction;
            return;
        }

        // if (message.type === 'move') {
        //     const player = players.get(socket);
        //     if (!player) return; //まだ入室していない

        //     if (message.direction === 'right') {
        //         player.x = Math.min(10, player.x + 1);
        //     } else if (message.direction === 'left') {
        //         player.x = Math.max(0, player.x - 1);
        //     } else {
        //         return; // 知らない方向は受け取らない
        //     }
            
        //     broadcastRoomState(rooms.get(roomId));
            
        //     return;
        // }

        if (message.type !== 'chat' || roomId === null) return;
        if (typeof message.text !== 'string') return;

        const outgoing = JSON.stringify({ type: 'chat', text: message.text });

        for (const client of rooms.get(roomId)) {
            if (client !== socket && client.readyState === WebSocket.OPEN) {
                client.send(outgoing);
            }
        }
 
        
        // const message = JSON.stringify({ type: 'chat', text: data.toString() });
        // for (const client of webSockets.clients) {
        //     if (client.readyState === WebSocket.OPEN && client != socket) {
        //         client.send(message);
        //     }
        // }
    });

    socket.on('close', () => { //websocket 接続が終了したとき or クライアント側が socket.close() を呼んだとき
        players.delete(socket);

        const members = rooms.get(roomId);
        if (!members) return;

        members.delete(socket);

        if (members.size === 0) {
            rooms.delete(roomId);
            return;
        }

        for (const member of members) {
            players.get(member).direction = 0;
        }
        broadcastRoomState(members);
    });
});

let previousTickAt = null; //前のtickの開始時刻で，毎回入れ替える
const tickIntervals = []; //測定値を追加していく
const tickWorkTimes = [];
let updatedRoomsInWindow = 0;

setInterval(() => {
    const tickStartedAt = performance.now();
    const hasPreviousTick = previousTickAt !== null;

    if (hasPreviousTick) {
        tickIntervals.push(tickStartedAt - previousTickAt);
    }
    previousTickAt = tickStartedAt;

    for (const members of rooms.values()) {
        let changed = false;

        for (const member of members) {
            const player = players.get(member);
            const nextX = Math.max(0, Math.min(10, player.x + player.direction));

            if (nextX === player.x) continue;

            player.x = nextX;
            changed = true;
        }

        if (changed) {
            broadcastRoomState(members);

            if (hasPreviousTick) {
                updatedRoomsInWindow += 1;
            }
        }

    }

    if (hasPreviousTick) {
        tickWorkTimes.push(performance.now() - tickStartedAt)
    }

    if (tickIntervals.length === 100) {
        const sorted = tickIntervals.slice().sort((a, b) => a - b); // .slice 配列のコピーを作る /  .sort 配列の中身を入れ替える a-b は昇順
        const p95Index = Math.ceil(sorted.length * 0.95) - 1; // 95%の位置をindexで指定
        const p95 = sorted[p95Index]; //
        const max = sorted[sorted.length-1];

        const sortedWork = tickWorkTimes.slice().sort((a, b) => a - b);
        const workP95 = sortedWork[p95Index];

        const avgUpdatedRooms = updatedRoomsInWindow / tickIntervals.length;

        // console.log(
        //     `rooms=${rooms.size} tick p95=${p95.toFixed(1)} ms max=${max.toFixed(1)} ms`
        // );

        console.log(
            `[${PORT}] rooms=${rooms.size} tick p95=${p95.toFixed(1)} ms ` +
            `max=${max.toFixed(1)} ms work p95=${workP95.toFixed(1)} ms ` + 
            `updated rooms/tick=${avgUpdatedRooms.toFixed(1)}`
        );

        tickIntervals.length = 0;
        tickWorkTimes.length = 0;
        updatedRoomsInWindow = 0;
    }
}, 100); //100msに一回実行．プレイヤーは追加された順で処理される．まとめて座標更新を送るためタイミングは同じ．受信時間は届きやすさによる


httpServer.listen(PORT, '127.0.0.1', () => {
    console.log(`Server ready at http://127.0.0.1:${PORT}`)
});