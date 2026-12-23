const STORAGE_KEY = 'shareboard_draft_v1';
const WORLD_WIDTH = 6000;
const WORLD_HEIGHT = 4000;
const MAX_NODES = 150;
const MAX_IMAGES = 10;
const SHORT_LINK_CACHE_KEY = 'shareboard_short_link_cache_v1';
const MIN_SCALE = 0.25;
const MAX_SCALE = 2.5;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const workspace = document.getElementById('workspace');
const world = document.getElementById('boardWorld');
const boardTitle = document.getElementById('boardTitle');
const emptyHint = document.getElementById('emptyHint');
const imageInput = document.getElementById('imageInput');
const saveState = document.getElementById('saveState');
const saveIndicator = document.getElementById('saveIndicator');
const selectionInfo = document.getElementById('selectionInfo');
const zoomValue = document.getElementById('zoomValue');
const sharePanel = document.getElementById('sharePanel');
const shareUrl = document.getElementById('shareUrl');
const toastContainer = document.getElementById('toastContainer');
const imageViewer = document.getElementById('imageViewer');
const viewerImage = document.getElementById('viewerImage');

let board = { title: 'Моя доска', nodes: [] };
let selectedId = null;
let view = { x: 0, y: 0, scale: 1 };
let gesture = null;
let spaceDown = false;
let saveTimer = null;
let saveErrorShown = false;
let currentColor = 'violet';
let editingNodeId = null;
let lastPointer = null;

function makeId() {
    if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return 'node-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}


function showToast(message, type) {
    type = type || 'info';
    while (toastContainer.children.length >= 4) toastContainer.firstElementChild.remove();
    const toast = document.createElement('div');
    toast.className = 'toast ' + type;
    let icon = '';
    if (type === 'success') {
        icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L22 12L12 22L2 12L12 2z"/><path d="m8 12 3 3 5-6"/></svg>';
    } else if (type === 'error') {
        icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L22 12L12 22L2 12L12 2z"/><path d="M12 8v5m0 3h.01"/></svg>';
    } else {
        icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg>';
    }
    toast.innerHTML = '<div class="toast-progress"></div><div class="toast-content"><div class="toast-icon">' + icon + '</div><div class="toast-message"></div></div>';
    toast.querySelector('.toast-message').textContent = message;
    toastContainer.appendChild(toast);
    requestAnimationFrame(function () { toast.classList.add('show'); });
    setTimeout(function () {
        if (!toast.parentElement || toast.classList.contains('hide')) return;
        toast.classList.remove('show');
        toast.classList.add('hide');
        const progress = toast.querySelector('.toast-progress');
        if (progress) progress.style.animationPlayState = 'paused';
        setTimeout(function () { if (toast.parentElement) toast.remove(); }, 350);
    }, 3350);
}


function setSaveState(text, state) {
    saveState.textContent = text;
    saveIndicator.classList.toggle('busy', state === 'busy');
    saveIndicator.classList.toggle('error', state === 'error');
}

function getNode(id) {
    return board.nodes.find(function (node) { return node.id === id; });
}

function getBoardCenter() {
    return {
        x: (workspace.clientWidth / 2 - view.x) / view.scale,
        y: (workspace.clientHeight / 2 - view.y) / view.scale
    };
}

function applyView() {
    world.style.transform = 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.scale + ')';
    zoomValue.textContent = Math.round(view.scale * 100) + '%';
}

function centerBoard() {
    view.x = (workspace.clientWidth - WORLD_WIDTH * view.scale) / 2;
    view.y = (workspace.clientHeight - WORLD_HEIGHT * view.scale) / 2;
    applyView();
    scheduleSave();
}

function zoomAt(clientX, clientY, nextScale) {
    const rect = workspace.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const next = clamp(nextScale, MIN_SCALE, MAX_SCALE);
    const worldX = (px - view.x) / view.scale;
    const worldY = (py - view.y) / view.scale;
    view.x = px - worldX * next;
    view.y = py - worldY * next;
    view.scale = next;
    applyView();
    scheduleSave();
}


function setSelected(id) {
    selectedId = id;
    world.querySelectorAll('.board-node').forEach(function (element) {
        element.classList.toggle('selected', element.dataset.id === id);
    });
    const node = id ? getNode(id) : null;
    selectionInfo.textContent = node ? (node.title || (node.type === 'image' ? 'Фото' : 'Текст')) : 'Ничего не выбрано';
    document.querySelectorAll('.color-dot').forEach(function (button) {
        button.classList.toggle('active', node ? button.dataset.color === node.color : button.dataset.color === currentColor);
    });
}


function updateEmptyState() {
    emptyHint.classList.toggle('hidden', board.nodes.length > 0);
}

function createActionButton(action, label, icon) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'node-action';
    button.dataset.action = action;
    button.setAttribute('aria-label', label);
    button.title = label;
    button.textContent = icon;
    return button;
}


function renderTextContent(container, value) {
    container.replaceChildren();
    const text = String(value || '');
    const expression = /https?:\/\/[^\s<>"']+/gi;
    let cursor = 0;
    let match;
    while ((match = expression.exec(text)) !== null) {
        let url = match[0];
        let suffix = '';
        while (/[.,!?;:)\]]$/.test(url)) {
            suffix = url.slice(-1) + suffix;
            url = url.slice(0, -1);
        }
        if (!url) continue;
        container.appendChild(document.createTextNode(text.slice(cursor, match.index)));
        const link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = url;
        container.appendChild(link);
        if (suffix) container.appendChild(document.createTextNode(suffix));
        cursor = match.index + match[0].length;
    }
    container.appendChild(document.createTextNode(text.slice(cursor)));
}

function finishTextEditing(id) {
    const element = world.querySelector('[data-id="' + id + '"]');
    const node = getNode(id);
    if (!element || !node || node.type !== 'text') return;
    const viewElement = element.querySelector('.node-text-view');
    const textarea = element.querySelector('.node-textarea');
    renderTextContent(viewElement, node.text);
    viewElement.hidden = false;
    textarea.hidden = true;
    if (editingNodeId === id) editingNodeId = null;
}

function setTextEditing(id) {
    const node = getNode(id);
    if (!node || node.type !== 'text') return;
    if (editingNodeId && editingNodeId !== id) finishTextEditing(editingNodeId);
    editingNodeId = id;
    setSelected(id);
    const element = world.querySelector('[data-id="' + id + '"]');
    const viewElement = element.querySelector('.node-text-view');
    const textarea = element.querySelector('.node-textarea');
    viewElement.hidden = true;
    textarea.hidden = false;
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}

function renderNodes() {
    world.replaceChildren();
    board.nodes.forEach(function (node) {
        const element = document.createElement('article');
        element.className = 'board-node' + (node.id === selectedId ? ' selected' : '');
        element.dataset.id = node.id;
        element.dataset.color = node.color || 'violet';
        element.style.left = node.x + 'px';
        element.style.top = node.y + 'px';
        element.style.width = node.w + 'px';
        element.style.height = node.h + 'px';

        const toolbar = document.createElement('div');
        toolbar.className = 'node-toolbar';
        toolbar.dataset.dragHandle = '1';

        const title = document.createElement('input');
        title.className = 'node-title-input';
        title.type = 'text';
        title.maxLength = 40;
        title.autocomplete = 'off';
        title.spellcheck = false;
        title.value = node.title || (node.type === 'image' ? 'Фото' : 'Текст');
        title.dataset.field = 'title';
        title.setAttribute('aria-label', 'Название блока');
        toolbar.appendChild(title);

        const actions = document.createElement('div');
        actions.className = 'node-actions';
        actions.appendChild(createActionButton('duplicate', 'Дублировать', '⧉'));
        actions.appendChild(createActionButton('delete', 'Удалить', '×'));
        toolbar.appendChild(actions);
        element.appendChild(toolbar);

        if (node.type === 'image') {
            const imageWrap = document.createElement('div');
            imageWrap.className = 'node-image-wrap';
            const image = document.createElement('img');
            image.className = 'node-image';
            image.src = node.image;
            image.alt = node.caption || node.title || 'Фотография на доске';
            image.draggable = false;
            imageWrap.appendChild(image);
            element.appendChild(imageWrap);

            const caption = document.createElement('textarea');
            caption.className = 'node-caption';
            caption.rows = 1;
            caption.maxLength = 500;
            caption.placeholder = 'Добавить подпись...';
            caption.value = node.caption || '';
            caption.dataset.field = 'caption';
            element.appendChild(caption);
        } else {
            const textView = document.createElement('div');
            textView.className = 'node-text-view';
            textView.tabIndex = 0;
            textView.setAttribute('role', 'button');
            textView.setAttribute('aria-label', 'Открыть текст для редактирования');
            renderTextContent(textView, node.text);
            textView.hidden = editingNodeId === node.id;
            element.appendChild(textView);

            const textarea = document.createElement('textarea');
            textarea.className = 'node-textarea';
            textarea.placeholder = 'Напишите что-нибудь...';
            textarea.maxLength = 12000;
            textarea.value = node.text || '';
            textarea.dataset.field = 'text';
            textarea.spellcheck = true;
            textarea.hidden = editingNodeId !== node.id;
            element.appendChild(textarea);
        }

        const resize = document.createElement('button');
        resize.type = 'button';
        resize.className = 'resize-handle';
        resize.dataset.resizeHandle = '1';
        resize.setAttribute('aria-label', 'Изменить размер');
        element.appendChild(resize);
        world.appendChild(element);
    });
    updateEmptyState();
    setSelected(selectedId);
}


function scheduleSave() {
    setSaveState('Сохранение...', 'busy');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveLocal, 350);
}

function saveLocal() {
    clearTimeout(saveTimer);
    board.title = boardTitle.value.trim().slice(0, 60) || 'Моя доска';
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ board: board, view: view }));
        setSaveState('Сохранено в этом браузере', 'ok');
        saveErrorShown = false;
    } catch (error) {
        setSaveState('Не удалось сохранить', 'error');
        if (!saveErrorShown) {
            showToast('Локальное хранилище переполнено. Попробуйте убрать часть фотографий.', 'error');
            saveErrorShown = true;
        }
    }
}

function sanitizeBoard(data) {
    if (!data || typeof data !== 'object' || !Array.isArray(data.nodes)) throw new Error('Некорректная структура доски');
    const nodes = [];
    const seen = new Set();
    for (const item of data.nodes.slice(0, MAX_NODES)) {
        if (!item || typeof item !== 'object') continue;
        const id = typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(item.id) ? item.id : makeId();
        if (seen.has(id)) continue;
        seen.add(id);
        const type = item.type === 'image' ? 'image' : item.type === 'text' ? 'text' : null;
        if (!type) continue;
        const node = {
            id: id,
            type: type,
            x: clamp(Number(item.x) || 0, -2000, WORLD_WIDTH + 2000),
            y: clamp(Number(item.y) || 0, -2000, WORLD_HEIGHT + 2000),
            w: clamp(Number(item.w) || 320, 180, 1600),
            h: clamp(Number(item.h) || 220, 130, 1600),
            color: ['violet', 'blue', 'amber', 'green', 'rose'].includes(item.color) ? item.color : 'violet',
            title: typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 40) : (type === 'image' ? 'Фото' : 'Текст')
        };
        if (type === 'text') {
            node.text = typeof item.text === 'string' ? item.text.slice(0, 12000) : '';
        } else {
            if (typeof item.image !== 'string' || !/^data:image\/(webp|jpeg|png|gif);base64,[A-Za-z0-9+/=]+$/i.test(item.image)) continue;
            if (item.image.length > 500000) continue;
            node.image = item.image;
            node.caption = typeof item.caption === 'string' ? item.caption.slice(0, 500) : '';
            node.aspect = clamp(Number(item.aspect) || 1, 0.1, 10);
        }
        nodes.push(node);
    }
    return {
        title: typeof data.title === 'string' && data.title.trim() ? data.title.trim().slice(0, 60) : 'Моя доска',
        nodes: nodes
    };
}

function loadLocal() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return false;
        const saved = JSON.parse(raw);
        board = sanitizeBoard(saved.board || saved);
        if (saved.view && typeof saved.view === 'object') {
            view.scale = clamp(Number(saved.view.scale) || 1, MIN_SCALE, MAX_SCALE);
            view.x = clamp(Number(saved.view.x) || 0, -12000, 12000);
            view.y = clamp(Number(saved.view.y) || 0, -12000, 12000);
        }
        boardTitle.value = board.title;
        return true;
    } catch (error) {
        return false;
    }
}

function addText() {
    if (board.nodes.length >= MAX_NODES) {
        showToast('Достигнут лимит блоков на одной доске.', 'error');
        return;
    }
    const center = getBoardCenter();
    const node = {
        id: makeId(),
        type: 'text',
        x: Math.round(center.x - 170),
        y: Math.round(center.y - 110),
        w: 340,
        h: 230,
        color: currentColor,
        title: 'Текст',
        text: ''
    };
    board.nodes.push(node);
    editingNodeId = node.id;
    renderNodes();
    setSelected(node.id);
    scheduleSave();
    requestAnimationFrame(function () {
        const input = world.querySelector('[data-id="' + node.id + '"] .node-textarea');
        if (input) input.focus();
    });
}

function duplicateNode(id) {
    const original = getNode(id);
    if (!original) return;
    if (board.nodes.length >= MAX_NODES) {
        showToast('Достигнут лимит блоков на одной доске.', 'error');
        return;
    }
    const duplicate = Object.assign({}, original, {
        id: makeId(),
        x: original.x + 34,
        y: original.y + 34
    });
    board.nodes.push(duplicate);
    renderNodes();
    setSelected(duplicate.id);
    scheduleSave();
}

function deleteNode(id) {
    board.nodes = board.nodes.filter(function (node) { return node.id !== id; });
    if (selectedId === id) selectedId = null;
    if (editingNodeId === id) editingNodeId = null;
    renderNodes();
    scheduleSave();
}

function applyColor(color) {
    currentColor = color;
    const node = getNode(selectedId);
    if (node) {
        node.color = color;
        const element = world.querySelector('[data-id="' + node.id + '"]');
        if (element) element.dataset.color = color;
        scheduleSave();
    }
    setSelected(selectedId);
}




function startPan(event) {
    gesture = {
        type: 'pan',
        startX: event.clientX,
        startY: event.clientY,
        viewX: view.x,
        viewY: view.y
    };
    workspace.classList.add('is-panning');
    try { workspace.setPointerCapture(event.pointerId); } catch (error) {}
}


workspace.addEventListener('pointermove', function (event) {
    if (event.pointerType === 'mouse' || event.pointerType === 'pen') {
        lastPointer = { x: event.clientX, y: event.clientY };
    }
}, { passive: true });

workspace.addEventListener('pointerdown', function (event) {
    if (event.button === 2) {
        event.preventDefault();
        return;
    }
    const action = event.target.closest('[data-action]');
    if (action) return;
    const nodeElement = event.target.closest('.board-node');
    if (nodeElement) {
        setSelected(nodeElement.dataset.id);
        const node = getNode(nodeElement.dataset.id);
        if (event.target.closest('[data-resize-handle]')) {
            event.preventDefault();
            gesture = {
                type: 'resize',
                id: node.id,
                startX: event.clientX,
                startY: event.clientY,
                startW: node.w,
                startH: node.h,
                aspect: node.aspect || node.w / node.h
            };
            try { workspace.setPointerCapture(event.pointerId); } catch (error) {}
            return;
        }
        if (event.target.closest('input,textarea,a,button,[contenteditable="true"]')) return;
        if (event.target.closest('[data-drag-handle]') && event.button === 0) {
            event.preventDefault();
            gesture = {
                type: 'node',
                id: node.id,
                startX: event.clientX,
                startY: event.clientY,
                nodeX: node.x,
                nodeY: node.y
            };
            try { workspace.setPointerCapture(event.pointerId); } catch (error) {}
            return;
        }
        return;
    }
    if (event.button === 1 || (event.button === 0 && spaceDown)) {
        event.preventDefault();
        startPan(event);
        return;
    }
    if (event.button === 0) {
        if (event.target.closest('button,input,textarea,a,[contenteditable="true"]')) return;
        event.preventDefault();
        setSelected(null);
        startPan(event);
    }
});
workspace.addEventListener('pointermove', function (event) {
    if (!gesture) return;
    if (gesture.type === 'pan') {
        view.x = gesture.viewX + event.clientX - gesture.startX;
        view.y = gesture.viewY + event.clientY - gesture.startY;
        applyView();
        return;
    }
    const node = getNode(gesture.id);
    const element = node ? world.querySelector('[data-id="' + node.id + '"]') : null;
    if (!node || !element) return;
    const dx = (event.clientX - gesture.startX) / view.scale;
    const dy = (event.clientY - gesture.startY) / view.scale;
    if (gesture.type === 'node') {
        node.x = Math.round(gesture.nodeX + dx);
        node.y = Math.round(gesture.nodeY + dy);
        element.style.left = node.x + 'px';
        element.style.top = node.y + 'px';
    } else if (gesture.type === 'resize') {
        node.w = clamp(Math.round(gesture.startW + dx), 180, 1600);
        if (node.type === 'image') {
            node.h = clamp(Math.round(node.w / gesture.aspect + 75), 180, 1600);
        } else {
            node.h = clamp(Math.round(gesture.startH + dy), 130, 1600);
        }
        element.style.width = node.w + 'px';
        element.style.height = node.h + 'px';
    }
});

function endGesture() {
    if (!gesture) return;
    gesture = null;
    workspace.classList.remove('is-panning');
    scheduleSave();
}

workspace.addEventListener('pointerup', endGesture);
workspace.addEventListener('pointercancel', endGesture);
workspace.addEventListener('contextmenu', function (event) {
    if (event.target.closest('.board-node') || event.target === workspace) event.preventDefault();
});

world.addEventListener('click', function (event) {
    const action = event.target.closest('[data-action]');
    if (action) {
        const element = action.closest('.board-node');
        if (!element) return;
        const id = element.dataset.id;
        if (action.dataset.action === 'delete') deleteNode(id);
        if (action.dataset.action === 'duplicate') duplicateNode(id);
        return;
    }
    const image = event.target.closest('.node-image');
    if (image) {
        viewerImage.src = image.src;
        imageViewer.hidden = false;
        return;
    }
    const textView = event.target.closest('.node-text-view');
    if (textView && !event.target.closest('a')) {
        const element = textView.closest('.board-node');
        if (element) setTextEditing(element.dataset.id);
    }
});

world.addEventListener('focusout', function (event) {
    if (event.target.dataset.field !== 'text') return;
    const element = event.target.closest('.board-node');
    if (!element) return;
    const id = element.dataset.id;
    setTimeout(function () {
        if (editingNodeId !== id) return;
        const active = document.activeElement;
        if (active && active.closest('.board-node') === element && active.matches('.node-textarea')) return;
        finishTextEditing(id);
    }, 0);
});

world.addEventListener('keydown', function (event) {
    if (event.target.classList.contains('node-text-view') && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        const element = event.target.closest('.board-node');
        if (element) setTextEditing(element.dataset.id);
    }
});

world.addEventListener('input', function (event) {
    const field = event.target.dataset.field;
    if (!field) return;
    const element = event.target.closest('.board-node');
    const node = element ? getNode(element.dataset.id) : null;
    if (!node) return;
    if (field === 'text') {
        node.text = event.target.value.slice(0, 12000);
    } else if (field === 'caption') {
        node.caption = event.target.value.slice(0, 500);
    } else if (field === 'title') {
        node.title = event.target.value.trim().slice(0, 40) || (node.type === 'image' ? 'Фото' : 'Текст');
        selectionInfo.textContent = node.title;
    }
    scheduleSave();
});

document.getElementById('addTextButton').addEventListener('click', addText);
document.getElementById('emptyAddText').addEventListener('click', addText);
document.getElementById('addImageButton').addEventListener('click', function () { imageInput.click(); });
document.getElementById('emptyAddImage').addEventListener('click', function () { imageInput.click(); });


async function compressImage(file) {
    const bitmap = await createImageBitmap(file);
    try {
        let scale = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height));
        let quality = 0.78;
        let data = '';
        for (let attempt = 0; attempt < 7; attempt++) {
            const width = Math.max(1, Math.round(bitmap.width * scale));
            const height = Math.max(1, Math.round(bitmap.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d', { alpha: false });
            if (!context) throw new Error('Браузер не поддерживает обработку изображений');
            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, width, height);
            context.drawImage(bitmap, 0, 0, width, height);
            data = canvas.toDataURL('image/webp', quality);
            if (data.length <= 150000) break;
            if (quality > 0.5) quality -= 0.1;
            else scale *= 0.82;
        }
        if (!data || !data.startsWith('data:image/')) throw new Error('Не удалось обработать изображение');
        if (data.length > 250000) throw new Error('Изображение слишком большое даже после сжатия');
        return data;
    } finally {
        bitmap.close();
    }
}



async function addImageFiles(inputFiles, clientPoint) {
    const files = Array.from(inputFiles || []).filter(function (file) {
        return file && typeof file.type === 'string' && file.type.startsWith('image/');
    });
    if (!files.length) return;
    const imageCount = board.nodes.filter(function (node) { return node.type === 'image'; }).length;
    const availableImages = MAX_IMAGES - imageCount;
    const availableNodes = MAX_NODES - board.nodes.length;
    const allowed = Math.max(0, Math.min(availableImages, availableNodes));
    if (allowed <= 0) {
        showToast('Достигнут лимит фотографий или блоков на доске.', 'error');
        return;
    }
    if (files.length > allowed) showToast('Добавлено не более ' + allowed + ' фотографий из выбранных.', 'info');
    const rect = workspace.getBoundingClientRect();
    const center = clientPoint
        ? { x: (clientPoint.x - rect.left - view.x) / view.scale, y: (clientPoint.y - rect.top - view.y) / view.scale }
        : getBoardCenter();
    let added = 0;
    for (const file of files.slice(0, allowed)) {
        try {
            const data = await compressImage(file);
            const bitmap = await createImageBitmap(dataUrlToBlob(data));
            const aspect = bitmap.width / bitmap.height;
            bitmap.close();
            const width = aspect >= 1 ? 440 : Math.max(240, 440 * aspect);
            const height = width / aspect + 75;
            const offset = added * 28;
            board.nodes.push({
                id: makeId(),
                type: 'image',
                x: Math.round(center.x - width / 2 + offset),
                y: Math.round(center.y - height / 2 + offset),
                w: Math.round(width),
                h: Math.round(height),
                color: currentColor,
                title: file.name ? file.name.replace(/\.[^.]+$/, '').slice(0, 40) : 'Фото',
                image: data,
                caption: '',
                aspect: aspect
            });
            added++;
        } catch (error) {
            showToast((file.name || 'Изображение') + ': ' + (error.message || 'ошибка обработки'), 'error');
        }
    }
    if (added) {
        selectedId = board.nodes[board.nodes.length - 1].id;
        renderNodes();
        scheduleSave();
        showToast('Добавлено фотографий: ' + added, 'success');
    }
}

imageInput.addEventListener('change', async function () {
    const files = Array.from(imageInput.files || []);
    imageInput.value = '';
    await addImageFiles(files);
});

document.addEventListener('paste', function (event) {
    const target = event.target;
    if (target && target.closest && target.closest('input,textarea,[contenteditable="true"]')) return;
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const files = [];
    const seen = new Set();
    if (clipboard.items) {
        Array.from(clipboard.items).forEach(function (item) {
            if (item.kind !== 'file' || !item.type || !item.type.startsWith('image/')) return;
            const file = item.getAsFile();
            if (file && !seen.has(file)) {
                seen.add(file);
                files.push(file);
            }
        });
    }
    if (clipboard.files) {
        Array.from(clipboard.files).forEach(function (file) {
            if (file.type && file.type.startsWith('image/') && !seen.has(file)) {
                seen.add(file);
                files.push(file);
            }
        });
    }
    if (!files.length) return;
    event.preventDefault();
    addImageFiles(files, lastPointer);
});


function dataUrlToBlob(dataUrl) {
    const parts = dataUrl.split(',');
    const mime = parts[0].match(/:(.*?);/)[1];
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
}

document.querySelectorAll('.color-dot').forEach(function (button) {
    button.addEventListener('click', function () { applyColor(button.dataset.color); });
});

document.getElementById('zoomInButton').addEventListener('click', function () {
    const rect = workspace.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, view.scale * 1.15);
});
document.getElementById('zoomOutButton').addEventListener('click', function () {
    const rect = workspace.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, view.scale / 1.15);
});
zoomValue.addEventListener('click', function () {
    const rect = workspace.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 1);
});
document.getElementById('centerBoardButton').addEventListener('click', centerBoard);

workspace.addEventListener('wheel', function (event) {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.09 : 1 / 1.09;
    zoomAt(event.clientX, event.clientY, view.scale * factor);
}, { passive: false });

document.addEventListener('keydown', function (event) {
    const editing = event.target.matches('input,textarea,[contenteditable="true"]') || event.target.closest('.node-text-view');
    if (event.code === 'Space' && !editing) {
        spaceDown = true;
        event.preventDefault();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveLocal();
        showToast('Черновик сохранён', 'success');
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd' && !editing && selectedId) {
        event.preventDefault();
        duplicateNode(selectedId);
    }
    if (!editing && (event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
        event.preventDefault();
        deleteNode(selectedId);
    }
    if (event.key === 'Escape') {
        if (!imageViewer.hidden) {
            imageViewer.hidden = true;
            viewerImage.src = '';
        } else {
            setSelected(null);
        }
    }
});
document.addEventListener('keyup', function (event) {
    if (event.code === 'Space') spaceDown = false;
});
window.addEventListener('blur', function () {
    spaceDown = false;
    endGesture();
});
document.getElementById('viewerClose').addEventListener('click', function () {
    imageViewer.hidden = true;
    viewerImage.src = '';
});
imageViewer.addEventListener('click', function (event) {
    if (event.target === imageViewer) {
        imageViewer.hidden = true;
        viewerImage.src = '';
    }
});

boardTitle.addEventListener('input', function () {
    board.title = boardTitle.value.slice(0, 60);
    scheduleSave();
});
boardTitle.addEventListener('blur', function () {
    if (!boardTitle.value.trim()) boardTitle.value = 'Моя доска';
    board.title = boardTitle.value.trim();
    scheduleSave();
});

async function deflateRaw(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflateRaw(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
        const part = await reader.read();
        if (part.done) break;
        total += part.value.length;
        if (total > 12000000) {
            await reader.cancel();
            throw new Error('Данные доски слишком большие');
        }
        chunks.push(part.value);
    }
    const output = new Uint8Array(total);
    let offset = 0;
    chunks.forEach(function (chunk) {
        output.set(chunk, offset);
        offset += chunk.length;
    });
    return output;
}

function bytesToBase64Url(bytes) {
    let binary = '';
    const size = 0x8000;
    for (let i = 0; i < bytes.length; i += size) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + size));
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value) {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - base64.length % 4) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

function serializeBoard() {
    return JSON.stringify({
        version: 1,
        title: boardTitle.value.trim() || 'Моя доска',
        nodes: board.nodes
    });
}


async function generateShareUrl() {
    const base = window.location.href.split('#')[0];
    const json = serializeBoard();
    const candidates = [];
    const bytes = encoder.encode(json);
    candidates.push({ url: base + '#r=' + bytesToBase64Url(bytes) });
    if (typeof CompressionStream !== 'undefined') {
        try {
            const compressed = await deflateRaw(bytes);
            candidates.push({ url: base + '#c=' + bytesToBase64Url(compressed) });
        } catch (error) {}
    }
    if (typeof LZString !== 'undefined') {
        try {
            candidates.push({ url: base + '#s=' + LZString.compressToEncodedURIComponent(json) });
        } catch (error) {}
    }
    candidates.sort(function (a, b) { return a.url.length - b.url.length; });
    return candidates[0].url;
}

function getCachedShortLink(longUrl) {
    try {
        const cached = JSON.parse(localStorage.getItem(SHORT_LINK_CACHE_KEY) || 'null');
        const valid = cached && cached.longUrl === longUrl && typeof cached.shortUrl === 'string' && /^https:\/\/(?:4lin\.uk|v\.gd|is\.gd)\/[A-Za-z0-9]+$/i.test(cached.shortUrl);
        return valid ? cached.shortUrl : '';
    } catch (error) {
        return '';
    }
}

function cacheShortLink(longUrl, shortUrl) {
    try {
        localStorage.setItem(SHORT_LINK_CACHE_KEY, JSON.stringify({ longUrl: longUrl, shortUrl: shortUrl }));
    } catch (error) {}
}

async function requestShortLink4Lin(longUrl) {
    const controller = new AbortController();
    const timeout = setTimeout(function () { controller.abort(); }, 7000);
    try {
        const endpoint = 'https://4lin.uk/api.php?action=shorten&url=' + encodeURIComponent(longUrl);
        const response = await fetch(endpoint, { method: 'GET', mode: 'cors', cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const data = await response.json();
        if (!data || data.success !== true || typeof data.short_url !== 'string' || !/^https:\/\/4lin\.uk\/[A-Za-z0-9]+$/i.test(data.short_url)) {
            throw new Error(data && (data.message || data.error) ? data.message || data.error : 'Некорректный ответ сервиса');
        }
        return data.short_url;
    } catch (error) {
        if (error.name === 'AbortError') throw new Error('4lin.uk: превышено время ожидания');
        throw new Error('4lin.uk: ' + (error.message || 'соединение не установлено'));
    } finally {
        clearTimeout(timeout);
    }
}

function requestShortLinkJsonp(longUrl, host) {
    return new Promise(function (resolve, reject) {
        const callbackName = 'shareBoardShort_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2);
        const script = document.createElement('script');
        let finished = false;
        let timeout = null;
        function cleanup() {
            if (finished) return;
            finished = true;
            if (timeout) clearTimeout(timeout);
            script.onerror = null;
            if (script.parentNode) script.parentNode.removeChild(script);
            try { delete window[callbackName]; } catch (error) { window[callbackName] = undefined; }
        }
        timeout = setTimeout(function () {
            cleanup();
            reject(new Error(host + ': превышено время ожидания'));
        }, 6000);
        window[callbackName] = function (data) {
            const shortUrl = data && data.shorturl;
            let valid = false;
            try {
                const parsed = new URL(shortUrl);
                valid = parsed.protocol === 'https:' && parsed.hostname === host && /^\/[A-Za-z0-9]+$/.test(parsed.pathname);
            } catch (error) {}
            if (!data || data.errorcode || !valid) {
                const message = data && data.errormessage ? data.errormessage : 'Некорректный ответ сервиса';
                cleanup();
                reject(new Error(host + ': ' + message));
                return;
            }
            cleanup();
            resolve(shortUrl);
        };
        script.onerror = function () {
            cleanup();
            reject(new Error(host + ': соединение не установлено'));
        };
        script.src = 'https://' + host + '/create.php?format=json&callback=' + encodeURIComponent(callbackName) + '&url=' + encodeURIComponent(longUrl);
        document.head.appendChild(script);
    });
}

async function shortenShareLink(longUrl) {
    const cached = getCachedShortLink(longUrl);
    if (cached) return cached;
    const providers = [
        function () { return requestShortLink4Lin(longUrl); },
        function () { return requestShortLinkJsonp(longUrl, 'v.gd'); },
        function () { return requestShortLinkJsonp(longUrl, 'is.gd'); }
    ];
    const errors = [];
    for (const provider of providers) {
        try {
            const shortUrl = await provider();
            cacheShortLink(longUrl, shortUrl);
            return shortUrl;
        } catch (error) {
            errors.push(error.message || 'Неизвестная ошибка');
        }
    }
    throw new Error(errors.join(' | '));
}


async function copyText(value) {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(value);
            return true;
        }
    } catch (error) {}
    const temporary = document.createElement('textarea');
    temporary.value = value;
    temporary.style.position = 'fixed';
    temporary.style.opacity = '0';
    document.body.appendChild(temporary);
    temporary.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch (error) {}
    temporary.remove();
    return copied;
}

document.getElementById('shareButton').addEventListener('click', async function () {
    const button = this;
    const previous = button.innerHTML;
    button.disabled = true;
    button.textContent = 'Создаю ссылку...';
    try {
        const url = await generateShareUrl();
        shareUrl.value = url;
        sharePanel.hidden = false;
        const copied = await copyText(url);
        showToast(copied ? 'Ссылка скопирована' : 'Ссылка готова — скопируйте её из поля', copied ? 'success' : 'info');
        if (url.length > 1500000) showToast('Ссылка получилась очень длинной. Для удобной отправки уменьшите число фотографий.', 'error');
    } catch (error) {
        showToast('Не удалось создать ссылку: ' + (error.message || 'ошибка сжатия'), 'error');
    } finally {
        button.disabled = false;
        button.innerHTML = previous;
    }
});


document.getElementById('copyUrlButton').addEventListener('click', async function () {
    const copied = await copyText(shareUrl.value);
    showToast(copied ? 'Ссылка скопирована' : 'Не удалось скопировать ссылку', copied ? 'success' : 'error');
});

document.getElementById('shortenUrlButton').addEventListener('click', async function () {
    const button = this;
    const previous = button.textContent;
    button.disabled = true;
    button.textContent = 'Сокращаю...';
    try {
        const fullUrl = await generateShareUrl();
        shareUrl.value = fullUrl;
        const shortUrl = await shortenShareLink(fullUrl);
        shareUrl.value = shortUrl;
        const copied = await copyText(shortUrl);
        showToast(copied ? 'Короткая ссылка скопирована' : 'Короткая ссылка создана', copied ? 'success' : 'info');
    } catch (error) {
        showToast('Не удалось сократить ссылку. Полная ссылка осталась в поле.', 'error');
    } finally {
        button.disabled = false;
        button.textContent = previous;
    }
});


document.getElementById('closeSharePanel').addEventListener('click', function () {
    sharePanel.hidden = true;
});

async function decodeShareHash() {
    const hash = window.location.hash;
    if (!hash || hash.length < 4) return null;
    const separator = hash.indexOf('=');
    if (separator < 0) return null;
    const mode = hash.slice(1, separator);
    const payload = hash.slice(separator + 1);
    if (payload.length > 10000000) throw new Error('Ссылка слишком большая');
    let json;
    if (mode === 'c') {
        if (typeof DecompressionStream === 'undefined') throw new Error('Этот браузер не поддерживает распаковку ссылки');
        json = decoder.decode(await inflateRaw(base64UrlToBytes(payload)));
    } else if (mode === 'r') {
        json = decoder.decode(base64UrlToBytes(payload));
    } else if (mode === 's') {
        if (typeof LZString === 'undefined') throw new Error('Не загрузилась библиотека распаковки');
        json = LZString.decompressFromEncodedURIComponent(payload);
    } else {
        throw new Error('Неизвестный формат ссылки');
    }
    if (!json) throw new Error('Пустые данные доски');
    const parsed = JSON.parse(json);
    return sanitizeBoard(parsed);
}

async function openSharedBoard() {
    try {
        const imported = await decodeShareHash();
        if (!imported) return false;
        board = imported;
        editingNodeId = null;
        boardTitle.value = board.title;
        selectedId = null;
        renderNodes();
        centerBoard();
        saveLocal();
        history.replaceState(null, '', window.location.pathname + window.location.search);
        showToast('Доска загружена из ссылки', 'success');
        return true;
    } catch (error) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
        showToast('Не удалось открыть доску: ' + (error.message || 'ошибка данных'), 'error');
        return false;
    }
}

document.getElementById('newBoardButton').addEventListener('click', function () {
    if (board.nodes.length && !window.confirm('Создать новую доску? Текущий черновик будет заменён. Скопируйте ссылку, если хотите сохранить его отдельно.')) return;
    board = { title: 'Моя доска', nodes: [] };
    editingNodeId = null;
    boardTitle.value = board.title;
    selectedId = null;
    view.scale = 1;
    centerBoard();
    renderNodes();
    sharePanel.hidden = true;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    scheduleSave();
});

window.addEventListener('resize', function () {
    applyView();
});

async function init() {
    loadLocal();
    if (!view.x && !view.y) {
        view.scale = 1;
        centerBoard();
    } else {
        applyView();
    }
    renderNodes();
    const loaded = await openSharedBoard();
    if (!loaded) {
        boardTitle.value = board.title;
        saveLocal();
    }
}

init();
