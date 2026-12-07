import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs/promises';
import {createHash, randomUUID} from 'node:crypto';

export const WORKBOOK = '委託期間管理線表_GoogleDrive対応版 .xlsx';
export const DRIVE_WORKBOOK = '委託期間管理線表_GoogleDrive対応版.xlsx';
const readScript = fileURLToPath(new URL('./read-rentals.ps1', import.meta.url));
const execute = promisify(execFile);
const shelfIds = new Map([
    ['大型棚A', 'large-a'], ['大型棚B', 'large-b'],
    ['小型棚A', 'small-a'], ['小型棚B', 'small-b'], ['小型棚C', 'small-c']
]);
const circled = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯';

function date(value) {
    if (!value) return null;
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric >= 61 && numeric <= 2958465) {
        return new Date(Date.UTC(1899, 11, 30) + Math.floor(numeric) * 86400000).toISOString().slice(0, 10);
    }
    const match = String(value).match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:T00:00:00(?:\.\d+)?Z?)?$/);
    if (!match) return null;
    const iso = match.slice(1).map(part => part.padStart(2, '0')).join('-');
    const parsed = new Date(iso);
    return Number.isFinite(+parsed) && parsed.toISOString().startsWith(iso) ? iso : null;
}

function runWorkbook(file, editsFile = '') {
    return execute('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        '& ([scriptblock]::Create([IO.File]::ReadAllText($env:SHELF_RENTALS_SCRIPT)))'
    ], {
        windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024,
        env: {...process.env, SHELF_RENTALS_WORKBOOK: file, SHELF_RENTALS_EDIT: editsFile,
            SHELF_RENTALS_SHEET: '委託期間 線表', SHELF_RENTALS_SCRIPT: readScript}
    });
}

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const privateFile = (root, file) => path.join(root, 'local-admin', file);
const storePath = root => privateFile(root, 'rentals-data.json');
const templatePath = root => privateFile(root, 'rentals-template.xlsx');

function interpret({row, cells}) {
    const start = date(cells.D);
    const end = date(cells.E);
    const location = cells.G?.trim() || '';
    const faceText = cells.H?.trim() || '';
    const shelfId = shelfIds.get(location.normalize('NFKC')) ?? null;
    const faces = [...new Set([...faceText.replace(/[\u2460-\u246f]/g, char => ' ' + (circled.indexOf(char) + 1) + ' ')
        .normalize('NFKC').matchAll(/\d+/g)].map(match => Number(match[0])))];
    const residue = faceText.replace(/[\u2460-\u246f]/g, '').normalize('NFKC').replace(/[0-9\s、,・/]+/g, '');
    return {row, customer: cells.A.trim(), status: cells.B || '', type: cells.C || '', start, end, notes: cells.F || '',
        location, faceText, shelfId, faces: shelfId && !residue && faces.every(face => face >= 1 && face <= 16) ? faces : [],
        validPeriod: Boolean(start && (!cells.E || (end && end >= start)))};
}
async function readWorkbook(file) {
    let source;
    let revision;
    try {
        revision = hash(await fs.readFile(file));
        const {stdout} = await runWorkbook(file);
        source = JSON.parse(stdout.replace(/^\uFEFF/, ''));
        if (hash(await fs.readFile(file)) !== revision) throw new Error('Workbook changed');
    } catch {
        throw new Error('Excelを読み込めませんでした。指定の線表ファイルが作業フォルダにあるか確認してください。');
    }
    const headers = source.find(entry => entry.row === 8)?.cells;
    if (headers?.A !== '委託者名' || headers.D !== '開始日' || headers.E !== '終了日' ||
        headers.G !== '展示場所' || headers.H !== '利用面（棚）') {
        throw new Error('Excelの8行目の見出しが、委託期間線表の形式と一致しません。');
    }
    const records = source.filter(({row, cells}) => row > 8 && Object.values(cells).some(value => value.trim()));
    return {revision, records};
}

async function readLocal(root) {
    try {
        const raw = await fs.readFile(storePath(root));
        return {revision:hash(raw), data:JSON.parse(raw), initialized:true};
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        const {revision, records} = await readWorkbook(path.join(root, WORKBOOK));
        return {revision, data:{records, edits:[]}, initialized:false};
    }
}

const stateOf = current => ({revision:current.revision, initialized:current.initialized, canAdd:true,
    rentals:current.data.records.filter(record => record.cells.A?.trim()).map(interpret)});
export const rentalState = async root => stateOf(await readLocal(root));

function checkRevision(current, revision) {
    if (revision !== current.revision) throw Object.assign(new Error('線表が変更されています。再読み込みしてから編集してください。'), {status:409});
}

async function persist(root, current) {
    const bytes = JSON.stringify(current.data);
    const temp = privateFile(root, randomUUID() + '.json');
    try {
        if (!current.initialized) {
            const template = await fs.readFile(path.join(root, WORKBOOK));
            if (hash(template) !== current.revision) throw new Error('元のExcelが変更されました。再読み込みしてください。');
            await fs.writeFile(templatePath(root), template);
        }
        await fs.writeFile(temp, bytes, {flag:'wx'});
        await fs.rename(temp, storePath(root));
        return stateOf({data:current.data, revision:hash(bytes), initialized:true});
    } finally {
        await fs.unlink(temp).catch(() => {});
    }
}

export async function createRentalSchedule(root, revision) {
    const current = await readLocal(root);
    checkRevision(current, revision);
    return current.initialized ? stateOf(current) : persist(root,current);
}

export async function saveRental(root, input) {
    const current = await readLocal(root);
    checkRevision(current, input.revision);
    const {records, edits} = current.data;
    const row = input.row ?? records.reduce((last, record) => Math.max(last, record.row), 8) + 1;
    if (input.row != null && !records.some(record => record.row === row && record.cells.A?.trim())) {
        throw new Error('編集対象の契約が見つかりません。');
    }
    const value = key => {
        const raw = input[key] ?? '';
        if (typeof raw !== 'string' || raw.length > 1000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(raw)) throw new Error('入力内容を確認してください。');
        return raw.trim();
    };
    const customer = value('customer');
    const start = value('start');
    const end = value('end');
    if (!customer || !start || date(start) !== start || (end && (date(end) !== end || end < start))) {
        throw new Error('委託者名と開始日を入力し、終了日が開始日以降であることを確認してください。');
    }
    const serial = iso => iso ? (Date.parse(iso) - Date.UTC(1899, 11, 30)) / 86400000 : '';
    if (serial(start) < 61) throw new Error('開始日に1900年3月1日以降を入力してください。');
    const edit = {row, cells:{A:customer, B:value('status'), C:value('type'), D:serial(start), E:serial(end),
        F:value('notes'), G:value('location'), H:value('faceText')}};
    const index = records.findIndex(record => record.row === row);
    if (index === -1) records.push(edit);
    else records[index] = edit;
    if (!edits.includes(row)) edits.push(row);
    return persist(root,current);
}

export async function exportRentals(root, expectedRevision) {
    const current = await readLocal(root);
    if (expectedRevision && expectedRevision !== current.revision) throw new Error('線表が変更されています。再読み込みしてください。');
    if (!current.initialized) {
        const bytes = await fs.readFile(path.join(root, WORKBOOK));
        if (hash(bytes) !== current.revision) throw new Error('元のExcelが変更されました。再読み込みしてください。');
        return bytes;
    }
    if (!current.data.edits.length) return fs.readFile(templatePath(root));
    const temp = privateFile(root, randomUUID() + '.xlsx');
    const inputs = privateFile(root, randomUUID() + '.json');
    try {
        const edits = new Set(current.data.edits);
        await fs.copyFile(templatePath(root), temp);
        await fs.writeFile(inputs, JSON.stringify(current.data.records.filter(record => edits.has(record.row))), {flag:'wx'});
        await runWorkbook(temp, inputs);
        return await fs.readFile(temp);
    } finally {
        await Promise.all([temp,inputs].map(file => fs.unlink(file).catch(() => {})));
    }
}

export async function updateDriveCopy(root, {folder, revision}) {
    const requested = typeof folder === 'string' ? folder.trim().replace(/^"(.*)"$/, '$1') : '';
    if (!path.isAbsolute(requested) || requested.startsWith('\\\\')) {
        throw new Error('保存先フォルダか .xlsx ファイルのフルパスを指定してください。');
    }
    const entry = await fs.stat(requested).catch(error => {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        return null;
    });
    const isFolder = entry?.isDirectory();
    if (!isFolder && (path.extname(requested).toLowerCase() !== '.xlsx' || (entry && !entry.isFile()))) {
        throw new Error('保存先フォルダが見つかりません。フォルダのパスか .xlsx ファイルのパスを確認してください。');
    }
    const directory = await fs.realpath(isFolder ? requested : path.dirname(requested)).catch(error => {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        throw new Error('保存先の親フォルダが見つかりません。パスを確認してください。');
    });
    if (!(await fs.stat(directory)).isDirectory()) throw new Error('保存先の親フォルダを指定してください。');
    const relative = path.relative(root, directory);
    if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
        throw new Error('サイトの作業フォルダ外にあるGoogle Driveの同期フォルダを指定してください。');
    }
    const filename = isFolder ? DRIVE_WORKBOOK : path.basename(requested);
    const bytes = await exportRentals(root, revision);
    const temp = path.join(directory, '.' + randomUUID() + '.tmp');
    try {
        await fs.writeFile(temp, bytes, {flag:'wx'});
        await fs.rename(temp, path.join(directory, filename));
        return filename;
    } catch (error) {
        if (['EACCES','EPERM','EBUSY'].includes(error.code)) {
            throw new Error('保存先に書き込めません。対象のExcelを閉じ、フォルダへの書き込み権限を確認してください。');
        }
        throw error;
    } finally {
        await fs.unlink(temp).catch(() => {});
    }
}
