import { spawn } from 'node:child_process';

const count = process.argv[2] || '3';

if (!['1', '3'].includes(count)) {
    throw Error('Use 1 or 3');
}

const children = [];
let stopping = false; //システム全体が終了処理中か

function run(file, args, port) {
    const child = spawn(process.execPath, [file, ...args], {
        env: {
            ...process.env,
            PORT: String(port)
        },
        stdio: 'inherit'
    });

    children.push(child);

    // child.once('exit', code => stop(code ?? 1));
    child.once('exit', code => {
        const index = children.indexOf(child);

        if (index !== -1) {
            children.splice(index, 1);
        }
        if (stopping) return;

        if (file === 'server.mjs') {
            console.log(`Server ${port} stopped`);
            
            setTimeout(() => {
                if (!stopping) {
                    run(file, args, port);
                }
            }, 3000);
        } else {
            stop(code ?? 1);
        }
    });
}

function stop(code) {
    stopping = true;

    for(const child of children) {
        child.kill();
    }

    process.exit(code);
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

for (let i = 1; i <= Number(count); i++) {
    run('server.mjs', [], 3000+i);
}

run('matcher.mjs', [count], 3000);