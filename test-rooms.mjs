import WebSocket from "ws";
import { setTimeout as wait } from 'node:timers/promises';
// import { time } from "node:console";

const roomCount = Number(process.argv[2] ?? 1);
if(![1, 5, 20, 60, 100].includes(roomCount)) {
    console.error('部屋数は 1, 5, 20, 60, 100 のいずれかを指定してください');
    process.exit(1); //エラー終了する
}

const sockets = [];
const owners = new Map();

async function joinRoom(roomId) {
    const response = await fetch(
        `http://127.0.0.1:3000/match?room=${encodeURIComponent(roomId)}`, {
            method: 'POST',
            signal: AbortSignal.timeout(5000)
        }
    );
     
    if (!response.ok) {
        throw new Error('サーバの割り当てに失敗しました');
    }
    const { port } = await response.json();

    if (owners.has(roomId) && owners.get(roomId) !== port) {
        throw new Error(`${roomId} が異なるサーバに割り当てられました`);
    }

    owners.set(roomId, port);

    return new Promise((resolve, reject) => {
        const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
        sockets.push(socket);

        const timeout = setTimeout(() => {
            reject(new Error(`${roomId} の入室応答が届きませんでした`))
        }, 5000);

        socket.on('error', (error) => {
            clearTimeout(timeout);
            reject(error);
        });

        socket.once('open', () => {
            socket.send(JSON.stringify({ type: 'join', roomId}));
        });

        function onMessage(data) {
            const message = JSON.parse(data.toString());
            if (message.type !== 'joined' && message.type !== 'error') return;

            clearTimeout(timeout);
            socket.off('message', onMessage);

            if (message.type === 'joined') {
                resolve();
            } else {
                reject(new Error(`${roomId} の入室に失敗しました．${message.text}`));
            }


        }
        socket.on('message', onMessage);
    });
}

try {
    const joins = [];

    for (let i = 1; i <= roomCount; i++) {
        const roomId = `T${String(i).padStart(3, '0')}`;
        joins.push(joinRoom(roomId), joinRoom(roomId));
    }

    await Promise.all(joins);

    for (const port of new Set(owners.values())) {
        const count = [...owners.values()].filter(p => p === port).length;

        console.log(`Server ${port}: ${count} rooms`);
    }

    console.log(`${roomCount} 部屋に ${sockets.length} 人が入室．移動開始`);

    for (let step = 0; step < 45; step++) {
        for (const [index, socket] of sockets.entries()) {
            if (socket.readyState !== WebSocket.OPEN) {
                throw new Error('テスト中に接続が切れました');
            }

            const direction = (step + index) % 2 === 0 ? 1 : -1;
            socket.send(JSON.stringify({ type: 'input', direction}));
        }
        await wait(800); //全員に移動方向を送ったあと，800ms 待ってから，次の移動方向を送る という意味
    }
    
    console.log('計測終了');
} catch (error) {
    console.error(error.message);
    process.exitCode = 1; // ターミナルや自動テストに失敗を伝えるための設定
} finally {
    for (const socket of sockets) {
        socket.close();
    }
}