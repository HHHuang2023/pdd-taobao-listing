import { collectCurrent, collectPasted, currentLink } from './product.js';
import { isFileStateError, saveBundle } from './save.js';
import { importTemplate, scarfTemplate } from './excel.js';
import { setting } from './settings.js';

const $ = id => document.getElementById(id);
let directory;
let template = scarfTemplate;
let busy = true;
let savedListing;
let savedFolderHandle;
let nativeMessagingGranted = false;
const nativePermission = {permissions: ['nativeMessaging']};

function status(message, state = '') {
  $('feedback').hidden = false;
  $('status').textContent = message;
  $('status').dataset.state = state;
}

function enable(enabled) {
  busy = !enabled;
  for (const element of $('collector').querySelectorAll('button,input,textarea')) {
    element.disabled = busy;
  }
}

function applyTemplate(next, category = next.category) {
  template = next;
  const builtIn = next === scarfTemplate;
  $('template-name').textContent = next.name + (builtIn ? ' · 内置模板' : ' · 自定义列');
  $('reset-template').hidden = builtIn;
  $('category').value = category;
}

async function pickFolder() {
  if (busy) return;
  enable(false);
  $('result').hidden = true;
  try {
    directory = await window.showDirectoryPicker({id: 'pdd-taobao-listing', mode: 'readwrite'});
    $('folder').textContent = directory.name;
    try {
      await setting('folder', directory);
      status('已选中保存位置。', 'success');
    } catch {
      status('已选中保存位置。本次可以采集，下次打开侧栏时可能需要重新选择。');
    }
  } catch (error) {
    if (isFileStateError(error)) {
      status('Edge 暂时无法读取这个文件夹。请确认磁盘可用，再点「选择文件夹」。', 'error');
    } else if (error.name !== 'AbortError') {
      status('选择文件夹失败。' + error.message, 'error');
    }
  } finally {
    enable(true);
  }
}

function showReport(report) {
  const {issues, title, listing, files} = report;
  savedListing = listing;
  $('browse-folder').hidden = true;
  $('open-folder-status').textContent = '';
  const failures = files.filter(file => file.error);
  const missingMain = !listing.counts['主图'];
  const message = failures.length ? '已保存资料包，' + failures.length + ' 个素材待重试。' :
    missingMain ? '已保存可读取的资料，主图待补。' : '已保存商品资料包。';
  status(message, 'success');
  $('result-title').textContent = title;
  $('result-path').textContent = directory.name + ' / ' + listing.folder;
  $('counts').replaceChildren(...Object.entries(listing.counts).map(([name, count]) => {
    const li = document.createElement('li');
    li.textContent = name + ' ' + count;
    return li;
  }));
  const errors = failures.map(file => file.type + ' · ' + file.error);
  $('issue-list').replaceChildren(...[...new Set([...issues, ...errors])].map(issue => {
    const li = document.createElement('li');
    li.textContent = issue;
    return li;
  }));
  $('issues').hidden = !issues.length && !errors.length;
  $('issues').open = Boolean(failures.length || missingMain);
  $('result').hidden = false;
}

async function openProductFolder() {
  if (busy || !savedListing) return;
  const button = $('open-folder');
  const feedback = $('open-folder-status');
  const {folder, folderToken} = savedListing;
  enable(false);
  button.disabled = true;
  feedback.textContent = '正在打开商品文件夹…';
  try {
    if (!nativeMessagingGranted) nativeMessagingGranted = await chrome.permissions.request(nativePermission);
    if (!nativeMessagingGranted) {
      feedback.textContent = '允许连接本地组件后即可打开文件夹。';
      $('browse-folder').hidden = !savedFolderHandle;
      return;
    }
    const reply = await chrome.runtime.sendMessage({type: 'open-product-folder', folder, token: folderToken});
    if (reply?.status === 'connection_error') throw new Error(reply.detail);
    $('browse-folder').hidden = !savedFolderHandle || reply?.status === 'opened';
    feedback.textContent = ({
      opened: '已打开商品文件夹。',
      cancelled: '已取消选择保存位置。',
      not_found: '选中的位置找不到这次导出的商品。请重新选择商品文件夹的上一级。',
      invalid: '商品目录信息无效，请重新采集。',
    })[reply?.status] ?? 'Windows 无法打开这个商品文件夹，请确认目录可访问。';
  } catch (error) {
    feedback.textContent = '打开失败。' + (error.message || '无法连接本地组件。');
    $('browse-folder').hidden = !savedFolderHandle;
  } finally {
    button.disabled = false;
    enable(true);
  }
}

async function browseProductFolder() {
  if (busy || !savedFolderHandle) return;
  try {
    await window.showDirectoryPicker({startIn: savedFolderHandle, mode: 'read'});
  } catch (error) {
    if (error.name !== 'AbortError') $('open-folder-status').textContent = '无法显示商品目录。' + error.message;
  }
}

async function run(collect) {
  if (busy) return;
  enable(false);
  $('result').hidden = true;
  $('progress').hidden = true;
  try {
    if (!directory) {
      status('请先选择保存文件夹。', 'error');
      return;
    }
    const options = {mode: 'readwrite'};
    if (await directory.queryPermission(options) !== 'granted' &&
        await directory.requestPermission(options) !== 'granted') {
      status('需要文件夹写入权限。请重新选择文件夹后再采集。', 'error');
      return;
    }
    status('正在读取商品信息…');
    const product = await collect();
    $('progress').hidden = false;
    const report = await saveBundle(directory, product, template, $('category').value.trim(), (done, total, group) => {
      $('progress').max = Math.max(1, total);
      $('progress').value = done;
      status(group ? '正在保存' + group + ' · ' + done + '/' + total : '正在写入采集记录…');
    });
    savedFolderHandle = await directory.getDirectoryHandle(report.listing.folder).catch(() => null);
    showReport(report);
  } catch (error) {
    if (isFileStateError(error)) {
      const file = error.message.startsWith('无法写入「') ? error.message : '';
      status(file + 'Edge 无法继续访问本地文件。请关闭正在使用这些文件的程序，点击「选择文件夹」重新选择原目录，然后重试。已保存的素材会复用。', 'error');
    } else if (error.name === 'NotAllowedError') {
      status('Edge 没有保存权限。请点击「选择文件夹」重新授权后重试。', 'error');
    } else {
      status(error.message || '采集失败，请重试。', 'error');
    }
  } finally {
    $('progress').hidden = true;
    enable(true);
  }
}

$('pick').addEventListener('click', pickFolder);
$('open-folder').addEventListener('click', openProductFolder);
$('browse-folder').addEventListener('click', browseProductFolder);
chrome.permissions.contains(nativePermission).then(granted => { nativeMessagingGranted = granted; }).catch(() => {});
chrome.permissions.onRemoved.addListener(removed => {
  if (removed.permissions?.includes('nativeMessaging')) nativeMessagingGranted = false;
});
$('choose-template').addEventListener('click', () => $('template-file').click());
$('template-file').addEventListener('change', async event => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  enable(false);
  try {
    const next = await importTemplate(file);
    applyTemplate(next);
    await setting('template', next);
    await setting('category', next.category);
    status('已读取模板列，请确认淘宝类目。', 'success');
  } catch (error) {
    status(isFileStateError(error) ?
      'Excel 模板可能已被修改或占用。请关闭 Excel 中的模板，再点「更换」重新选择。' :
      error.message, 'error');
  } finally {
    enable(true);
  }
});
$('reset-template').addEventListener('click', async () => {
  applyTemplate(scarfTemplate);
  try {
    await setting('template', null);
    await setting('category', scarfTemplate.category);
  } catch (error) {
    status(error.message, 'error');
  }
});
$('category').addEventListener('change', async event => {
  try {
    await setting('category', event.target.value.trim());
  } catch (error) {
    status(error.message, 'error');
  }
});
$('read-link').addEventListener('click', async () => {
  try {
    $('share').value = await currentLink();
    $('share').focus();
    $('share').select();
    status('已填入当前商品链接，可以直接采集或复制。', 'success');
  } catch (error) {
    status(error.message, 'error');
  }
});
$('current').addEventListener('click', () => run(collectCurrent));
$('collector').addEventListener('submit', event => {
  event.preventDefault();
  void run(() => collectPasted($('share').value));
});

enable(false);
try {
  const [savedDir, savedTemplate, savedCategory] = await Promise.all(['folder', 'template', 'category'].map(key => setting(key)));
  directory = savedDir;
  if (directory) $('folder').textContent = directory.name;
  applyTemplate(savedTemplate ?? scarfTemplate, savedCategory ?? undefined);
} catch (error) {
  applyTemplate(scarfTemplate);
  status('无法读取上次的设置。' + error.message, 'error');
} finally {
  enable(true);
}

