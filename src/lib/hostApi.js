// The host computer owns persistent data. Display terminals only call this API.
export const apiJson = async (url, options = {}) => {
  const response = await fetch(url, options);
  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || `HTTP ${response.status}`);
  }
  return response.status === 204 ? null : response.json();
};

export const reportClientDiagnostic = (scope, message) => {
  void fetch('/api/diagnostics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope, message }),
  }).catch(() => {});
};

export const exportMemoryToHost = async (payload) => apiJson('/api/memory/export', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
});

export const listMemoryHostDirectories = async () => apiJson('/api/memory/directories');

export const getActiveMirrorId = () => 'main';

export const saveCoreData = async (key, data) => {
  try {
    await apiJson(`/api/state/${encodeURIComponent(key)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  } catch (error) {
    console.error('Host state write failed:', error);
  }
};

export const loadCoreData = async (key) => {
  try {
    const response = await apiJson(`/api/state/${encodeURIComponent(key)}`);
    return response.value;
  } catch (error) {
    console.error('Host state read failed:', error);
    return null;
  }
};

const uploadAsset = (kind, id, name, blob) => apiJson(
  `/api/assets/${kind}/${encodeURIComponent(id)}?name=${encodeURIComponent(name)}`,
  {
    method: 'PUT',
    headers: { 'Content-Type': blob.type || 'application/octet-stream' },
    body: blob,
  },
);

export const saveMultiModelToDB = async (modelItem) => {
  const files = modelItem.files.map((file) => ({
    path: file.path || file.webkitRelativePath || file.name,
    type: file.blob?.type || file.type || 'application/octet-stream',
  }));

  await apiJson(`/api/models/${encodeURIComponent(modelItem.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: modelItem.name, files }),
  });

  for (let index = 0; index < modelItem.files.length; index += 1) {
    const file = modelItem.files[index];
    await apiJson(`/api/models/${encodeURIComponent(modelItem.id)}/files/${index}`, {
      method: 'PUT',
      headers: { 'Content-Type': files[index].type },
      body: file.blob || file,
    });
  }
};

export const loadModelsListFromDB = async () => apiJson('/api/models');

export const getMultiModelFromDB = async (id) => {
  const model = await apiJson(`/api/models/${encodeURIComponent(id)}`);
  const files = await Promise.all(model.files.map(async (file) => {
    const response = await fetch(file.url);
    if (!response.ok) throw new Error(`Cannot load model resource: ${file.path}`);
    return { path: file.path, blob: await response.blob() };
  }));
  return { ...model, files };
};

export const deleteMultiModelFromDB = async (id) => apiJson(
  `/api/models/${encodeURIComponent(id)}`,
  { method: 'DELETE' },
);

export const renameMultiModelInDB = async (id, name) => {
  const model = await apiJson(`/api/models/${encodeURIComponent(id)}`);
  const files = model.files.map(({ path, type }) => ({ path, type }));
  return apiJson(`/api/models/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, files }),
  });
};

export const loadModelFilesFromDB = async () => null;

export const saveBGMToDB = async (bgmItem) => uploadAsset(
  'bgm',
  bgmItem.id,
  bgmItem.name,
  bgmItem.blob,
);

export const loadBGMFromDB = async () => apiJson('/api/assets/bgm');

export const deleteBGMFromDB = async (id) => apiJson(
  `/api/assets/bgm/${encodeURIComponent(id)}`,
  { method: 'DELETE' },
);

export const saveImageToDB = async (key, dataUrl) => {
  if (!dataUrl) return apiJson(`/api/assets/title/${encodeURIComponent(key)}`, { method: 'DELETE' });
  const blob = await fetch(dataUrl).then((response) => response.blob());
  return uploadAsset('title', key, `${key}.png`, blob);
};

export const loadImageFromDB = async (key) => {
  const images = await apiJson('/api/assets/title');
  return images.find((item) => item.id === key)?.url || null;
};

export const saveBgItemToDB = async (bgItem) => {
  const blob = await fetch(bgItem.dataUrl).then((response) => response.blob());
  return uploadAsset('backgrounds', bgItem.id, bgItem.name, blob);
};

export const loadBgListFromDB = async () => apiJson('/api/assets/backgrounds');

export const deleteBgItemFromDB = async (id) => apiJson(
  `/api/assets/backgrounds/${encodeURIComponent(id)}`,
  { method: 'DELETE' },
);

export const saveModToDB = async (modItem) => {
  const mods = (await loadCoreData('app_mods')) || [];
  await saveCoreData('app_mods', [...mods.filter((mod) => mod.id !== modItem.id), modItem]);
};

export const loadModsFromDB = async () => (await loadCoreData('app_mods')) || [];

export const deleteModFromDB = async (id) => {
  const mods = (await loadModsFromDB()).filter((mod) => mod.id !== id);
  await saveCoreData('app_mods', mods);
};
