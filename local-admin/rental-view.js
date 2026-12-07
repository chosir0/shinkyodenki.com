const get = id => document.getElementById(id);
const iso = value => value.toISOString().slice(0, 10);
const within = (rental, day) => rental.validPeriod && rental.start <= day && (!rental.end || rental.end >= day);

export function initRentalView({today, load, locate, create, save, sync, download, showOccupants}) {
    const date = get('rental-day');
    const activeOnly = get('rental-only-active');
    const summary = get('rental-summary');
    const timeline = get('rental-timeline');
    const reload = get('rental-reload');
    const createButton = get('rental-create');
    const add = get('rental-add');
    const exportButton = get('rental-download');
    const driveButton = get('rental-drive-open');
    const editDialog = get('rental-edit');
    const editForm = get('rental-form');
    const driveDialog = get('rental-drive');
    const driveForm = get('rental-drive-form');
    let state;
    let editingRow;
    let rentals = null;
    date.value = today;

    function adopt(next) {
        state = next;
        rentals = next?.rentals ?? null;
        createButton.hidden = !next || next.initialized;
        add.disabled = !next?.canAdd;
        add.title = next && !next.canAdd ? 'Excelの入力行に空きがありません' : '';
        exportButton.disabled = !next;
        driveButton.disabled = !next;
        render();
    }

    function edit(rental) {
        editingRow = rental?.row ?? null;
        get('rental-edit-title').textContent = rental ? '契約を編集' : '契約を追加';
        editForm.reset();
        const location = editForm.elements.location;
        location.querySelector('[data-existing-location]')?.remove();
        if (rental?.location && !Array.from(location.options).some(option => option.value === rental.location)) {
            const option = new Option(rental.location, rental.location);
            option.dataset.existingLocation = '';
            location.add(option);
        }
        for (const input of editForm.elements) {
            if (input.name) input.value = rental?.[input.name] ?? (input.name === 'start' ? date.value : '');
        }
        get('rental-edit-status').textContent = '';
        editDialog.showModal();
    }

    function render(focusDay = false) {
        if (!rentals || !date.value) return;
        const [year, month] = date.value.split('-').map(Number);
        const days = Array.from({length: new Date(Date.UTC(year, month, 0)).getUTCDate()},
            (_, index) => iso(new Date(Date.UTC(year, month - 1, index + 1))));
        const active = rentals.filter(rental => within(rental, date.value));
        showOccupants(date.value, active);
        const visible = activeOnly.checked ? active : rentals.filter(rental => !rental.validPeriod ||
            (rental.start <= days.at(-1) && (!rental.end || rental.end >= days[0])));
        const unmapped = active.filter(rental => !rental.shelfId || !rental.faces.length).length;
        const invalid = rentals.filter(rental => !rental.validPeriod).length;
        summary.textContent = `${date.value} の期間内 ${active.length}件 ／ 表示 ${visible.length}件` +
            (state.initialized ? '' : ' ／ Excelから読み込んだ初期データ') +
            (unmapped ? ` ／ 棚・利用面を特定できない契約 ${unmapped}件` : '') +
            (invalid ? ` ／ 日付要確認 ${invalid}件` : '');

        const table = document.createElement('table');
        table.setAttribute('aria-label', `${year}年${month}月の委託期間`);
        const header = table.createTHead().insertRow();
        const detailsHeading = document.createElement('th');
        detailsHeading.scope = 'col';
        detailsHeading.textContent = '委託者・展示場所';
        header.append(detailsHeading);
        let selectedButton;
        for (const day of days) {
            const heading = document.createElement('th');
            heading.scope = 'col';
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = String(Number(day.slice(-2)));
            button.setAttribute('aria-label', day);
            button.setAttribute('aria-pressed', String(day === date.value));
            button.addEventListener('click', () => { date.value = day; render(true); });
            heading.append(button);
            header.append(heading);
            if (day === date.value) selectedButton = button;
        }
        const body = table.createTBody();
        for (const rental of visible) {
            const row = body.insertRow();
            const detail = document.createElement('th');
            detail.scope = 'row';
            const name = document.createElement('strong');
            name.textContent = rental.customer;
            const period = document.createElement('small');
            period.textContent = rental.validPeriod ? `${rental.start} 〜 ${rental.end ?? '継続'}` : `日付要確認（Excel ${rental.row}行）`;
            const location = document.createElement('small');
            location.textContent = [rental.location || '展示場所未入力', rental.faceText, rental.status, rental.type].filter(Boolean).join(' ／ ');
            detail.append(name, period, location);
            const editButton = document.createElement('button');
            editButton.type = 'button';
            editButton.textContent = '編集';
            editButton.setAttribute('aria-label', rental.customer + 'の契約を編集');
            editButton.addEventListener('click', () => edit(rental));
            detail.append(editButton);
            if (rental.shelfId) {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = '棚を表示';
                button.setAttribute('aria-label', rental.customer + 'の棚を表示');
                button.addEventListener('click', () => {
                    if (!locate(rental)) summary.textContent = '棚データの読み込みを確認してから、もう一度お試しください。';
                });
                detail.append(button);
            }
            row.append(detail);
            for (const day of days) {
                const cell = row.insertCell();
                cell.classList.toggle('rental-booked', within(rental, day));
                cell.classList.toggle('rental-selected-day', day === date.value);
            }
        }
        const scrollLeft = timeline.scrollLeft;
        timeline.replaceChildren(table);
        timeline.scrollLeft = scrollLeft;
        if (focusDay) selectedButton?.focus({preventScroll:true});
    }

    function shiftMonth(offset) {
        const [year, month] = (date.value || today).split('-').map(Number);
        date.value = iso(new Date(Date.UTC(year, month - 1 + offset, 1)));
        timeline.scrollLeft = 0;
        render();
    }

    async function refresh() {
        reload.disabled = true;
        summary.textContent = '線表を読み込んでいます…';
        try {
            const next = await load();
            if (!Array.isArray(next?.rentals)) {
                throw new Error('管理サーバーが旧バージョンです。「棚の空き状況を管理.cmd」をもう一度起動してください。');
            }
            adopt(next);
        } catch (error) {
            adopt(null);
            showOccupants(null, []);
            timeline.replaceChildren();
            summary.textContent = error.name === 'TimeoutError' ? '線表の読み込みがタイムアウトしました。再読み込みをお試しください。' : error.message;
        } finally {
            reload.disabled = false;
        }
    }

    date.addEventListener('change', () => { if (!date.value) date.value = today; render(); });
    activeOnly.addEventListener('change', () => render());
    get('rental-prev').addEventListener('click', () => shiftMonth(-1));
    get('rental-next').addEventListener('click', () => shiftMonth(1));
    reload.addEventListener('click', refresh);
    createButton.addEventListener('click', async () => {
        createButton.disabled = true;
        try {
            adopt(await create(state.revision));
            summary.textContent += ' ／ ローカル線表を作成しました。';
        } catch (error) { summary.textContent = error.message; }
        finally { createButton.disabled = false; }
    });
    add.addEventListener('click', () => edit());
    get('rental-edit-cancel').addEventListener('click', () => editDialog.close());
    get('rental-drive-cancel').addEventListener('click', () => driveDialog.close());
    driveButton.addEventListener('click', () => {
        driveForm.elements.folder.value = localStorage.getItem('rental-drive-folder') ?? '';
        get('rental-drive-status').textContent = '';
        driveDialog.showModal();
    });
    for (const dialog of [editDialog, driveDialog]) {
        dialog.addEventListener('cancel', event => {
            if (dialog.querySelector('button[type=submit]').disabled) event.preventDefault();
        });
    }
    editForm.addEventListener('submit', async event => {
        event.preventDefault();
        const submit = event.submitter;
        const cancel = get('rental-edit-cancel');
        const status = get('rental-edit-status');
        submit.disabled = cancel.disabled = true;
        status.textContent = '保存中…';
        try {
            adopt(await save({...Object.fromEntries(new FormData(editForm)), row:editingRow, revision:state.revision}));
            editDialog.close();
            summary.textContent += ' ／ ローカルの線表に保存しました。';
        } catch (error) { status.textContent = error.message; }
        finally { submit.disabled = cancel.disabled = false; }
    });
    driveForm.addEventListener('submit', async event => {
        event.preventDefault();
        const submit = event.submitter;
        const cancel = get('rental-drive-cancel');
        const status = get('rental-drive-status');
        const folder = driveForm.elements.folder.value.trim();
        submit.disabled = cancel.disabled = true;
        status.textContent = '保存中…';
        try {
            const result = await sync({folder, revision:state.revision});
            localStorage.setItem('rental-drive-folder', folder);
            status.textContent = result.message;
        } catch (error) { status.textContent = error.message; }
        finally { submit.disabled = cancel.disabled = false; }
    });
    exportButton.addEventListener('click', async () => {
        exportButton.disabled = true;
        try {
            const url = URL.createObjectURL(await download());
            const link = document.createElement('a');
            link.href = url;
            link.download = '委託期間管理線表_GoogleDrive対応版.xlsx';
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
        } catch (error) { summary.textContent = error.message; }
        finally { exportButton.disabled = false; }
    });
    refresh();
}
