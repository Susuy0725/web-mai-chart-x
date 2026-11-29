import { simpleToast, popupWindow, ensureJsMediaTags, syncDifficultySelectIndicators } from '../helper.js';
import { t } from '../i18n.js';
import { appContext } from '../core/appContext.js';
import {
    createSettingRow,
    createSettingDropdown,
} from './settingsModal.js';

/**
 * 開啟譜面資訊編輯彈窗
 * @param {Object} [options={}]
 */
export function openChartInfoModal(options = {}) {
    const getMaidata = options.getMaidata || appContext.get('getMaidata');
    const setMaidata = options.setMaidata || appContext.get('setMaidata');
    const getBackgroundImage = options.getBackgroundImage || appContext.get('getBackgroundImage');
    const setBackgroundImage = options.setBackgroundImage || appContext.get('setBackgroundImage');
    const rawImages = options.images !== undefined ? options.images : appContext.get('images');
    const images = typeof rawImages === 'function' ? rawImages() : rawImages;
    const editorBackgroundImage = options.editorBackgroundImage || appContext.get('editorBackgroundImage') || document.getElementById('editorBackgroundImage');
    const audioManager = options.audioManager || appContext.audioManager;
    const getNowDifficulty = options.getNowDifficulty || appContext.get('getNowDifficulty');
    const setNowDifficulty = options.setNowDifficulty || appContext.get('setNowDifficulty');
    const changeDifficulty = options.changeDifficulty || appContext.get('changeDifficulty') || document.getElementById('changeDifficulty');
    const saveMaidata = options.saveMaidata || appContext.get('saveMaidata');
    const projSet = options.projSet || appContext.get('projSet');
    const projGet = options.projGet || appContext.get('projGet');
    const maidata = getMaidata();
    const tempData = { ...(maidata || {}) };
    const inputRefs = {};

    /**
     * 核心邏輯：處理音訊 Metadata 並更新 tempData 與 UI
     * @param {File} file 音訊檔案
     */
    const processAudioMetadata = async (file) => {
        if (!file) {
            simpleToast({ content: t('toast.noAudioFile'), type: "error" });
            return;
        }

        const applyData = (title, artist) => {
            if (title) {
                tempData.title = title;
                if (inputRefs.title) inputRefs.title.value = title;
            }
            if (artist) {
                tempData.artist = artist;
                if (inputRefs.artist) inputRefs.artist.value = artist;
            }
        };

        // 1. 優先嘗試使用 jsmediatags 讀取 ID3 標籤
        let parsed = false;
        try {
            await ensureJsMediaTags();
            if (window.jsmediatags) {
                parsed = true;
                window.jsmediatags.read(file, {
                    onSuccess: (tag) => {
                        const { title, artist } = tag.tags;
                        applyData(title, artist);
                        simpleToast({ content: t('toast.tagReadSuccess', { title: title || t('popup.chartInfo.noTitle') }), type: "success" });
                    },
                    onError: (error) => {
                        console.warn("jsmediatags 讀取失敗，改用檔名解析:", error);
                        fallbackToFileName(file);
                    }
                });
            }
        } catch (err) {
            console.warn("載入 jsmediatags 失敗，改用檔名解析:", err);
        }
        if (!parsed) {
            fallbackToFileName(file);
        }

        // 2. 備案：從檔名解析 (格式預期為 "作者 - 標題")
        function fallbackToFileName(f) {
            const fileName = f.name.replace(/\.[^/.]+$/, ""); // 去除副檔名
            if (fileName.includes(" - ")) {
                const parts = fileName.split(" - ");
                applyData(parts.slice(1).join(" - ").trim(), parts[0].trim());
            } else {
                applyData(fileName, null);
            }
            simpleToast({ content: t('toast.fileNameParsed'), type: "info" });
        }
    };

    const createPopupContent = () => {
        const container = document.createElement('div');
        container.className = 'chart-info-container';
        const createButton = (text, eventHandler) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'popup-setting-element chart-info-btn';
            btn.textContent = text;
            if (eventHandler) {
                btn.addEventListener('click', eventHandler);
            }
            return btn;
        };

        const createSettingTextField = ({ value = '', labelText, assign, data, ref }) => {
            const input = document.createElement('input');
            input.type = 'text';
            input.className = 'popup-setting-input popup-setting-input-text chart-info-input';
            input.value = value ?? '';
            input.addEventListener('input', () => {
                if (data && assign) data[assign] = input.value;
            });
            if (ref && assign) ref[assign] = input;
            const row = createSettingRow(labelText, input);
            return { wrapper: row, input };
        };

        // 左側：圖片更換
        const defaultCoverUrl = images?.['no_image']?.src || 'Skin/Shared/no_image.png';
        const imgContainer = document.createElement('div');
        imgContainer.className = 'chart-info-img-container';
        const img = document.createElement('img');
        img.className = 'chart-info-img';
        img.onerror = () => {
            img.onerror = null;
            img.src = defaultCoverUrl;
        };

        const currentBg = typeof getBackgroundImage === 'function' ? getBackgroundImage() : null;
        let isImageSet = false;

        if (currentBg instanceof Blob && currentBg.size > 0) {
            try {
                img.src = URL.createObjectURL(currentBg);
                isImageSet = true;
            } catch (_) { }
        } else if (typeof currentBg === 'string' && currentBg.trim()) {
            img.src = currentBg;
            isImageSet = true;
        } else if (editorBackgroundImage && editorBackgroundImage.src && !editorBackgroundImage.src.endsWith('no_image.png')) {
            img.src = editorBackgroundImage.src;
            isImageSet = true;
        }

        if (!isImageSet) {
            img.src = defaultCoverUrl;
            if (typeof projGet === 'function') {
                projGet('background_image').then((bgFile) => {
                    if (!isImageSet && bgFile instanceof Blob && bgFile.size > 0) {
                        try {
                            const url = URL.createObjectURL(bgFile);
                            img.src = url;
                            isImageSet = true;
                            if (typeof setBackgroundImage === 'function') {
                                setBackgroundImage(bgFile);
                            }
                            if (editorBackgroundImage) {
                                editorBackgroundImage.src = url;
                            }
                        } catch (_) { }
                    }
                }).catch(() => { });
            }
        }

        const imgWrapper = document.createElement('div');
        imgWrapper.className = 'chart-info-img-wrapper';

        const overlay = document.createElement('div');
        overlay.className = 'chart-info-overlay';
        overlay.textContent = t('popup.chartInfo.clickToChangeImage');

        imgWrapper.appendChild(img);
        imgWrapper.appendChild(overlay);
        imgWrapper.addEventListener('click', () => {
            const fileInput = document.createElement('input');
            fileInput.type = 'file';
            fileInput.accept = 'image/*';
            fileInput.onchange = async (e) => {
                const file = e.target.files[0];
                if (file) {
                    const objectUrl = URL.createObjectURL(file);
                    img.src = objectUrl;
                    isImageSet = true;
                    if (typeof setBackgroundImage === 'function') {
                        setBackgroundImage(file);
                    }
                    if (editorBackgroundImage) {
                        editorBackgroundImage.src = objectUrl;
                        editorBackgroundImage.style.display = 'block';
                    }
                    if (typeof projSet === 'function') {
                        projSet('background_image', file).catch((err) => {
                            console.error('儲存封面至 IndexedDB 失敗:', err);
                        });
                    }
                }
            };
            fileInput.click();
        });
        imgContainer.appendChild(imgWrapper);
        imgContainer.appendChild(createButton(t('popup.chartInfo.readFromTrack'), () => {
            processAudioMetadata(audioManager.bgmFile);
        }));
        imgContainer.appendChild(createButton(t('popup.chartInfo.readOtherMetadata'), () => {
            const fileInput = document.createElement('input');
            fileInput.type = 'file';
            fileInput.accept = 'audio/*';
            fileInput.onchange = (e) => processAudioMetadata(e.target.files[0]);
            fileInput.click();
        }));

        // 右側：輸入欄位
        const diffContainer = document.createElement('div');
        diffContainer.className = 'chart-info-diff-container';

        // 建立主要欄位並存入 inputRefs (對齊設定頁元件)
        const titleField = createSettingTextField({ value: tempData.title, labelText: t('popup.chartInfo.titleLabel'), assign: 'title', data: tempData, ref: inputRefs });
        const artistField = createSettingTextField({ value: tempData.artist, labelText: t('popup.chartInfo.artistLabel'), assign: 'artist', data: tempData, ref: inputRefs });
        const descField = createSettingTextField({ value: tempData.des, labelText: t('popup.chartInfo.designerLabel'), assign: 'des', data: tempData, ref: inputRefs });

        diffContainer.append(titleField.wrapper, artistField.wrapper, descField.wrapper);

        // 難度選擇與等級
        const nowDifficulty = getNowDifficulty();
        const diffSelect = createSettingDropdown(nowDifficulty || '5', [
            { value: '7', label: 'ORIGINAL' }, { value: '6', label: 'RE:MASTER' },
            { value: '5', label: 'MASTER' }, { value: '4', label: 'EXPERT' },
            { value: '3', label: 'ADVANCED' }, { value: '2', label: 'BASIC' }, { value: '1', label: 'EASY' }
        ], 'chart-info-dropdown difficulty-select');
        syncDifficultySelectIndicators(diffSelect, tempData);
        inputRefs.difficulty = diffSelect;
        const dropdownRow = createSettingRow(t('popup.chartInfo.diffLabel'), diffSelect);

        diffSelect.addEventListener('change', (e) => {
            tempData.difficulty = e.target.value;
            updateDiffFields(e.target.value);
        });

        const infoText = document.createElement('div');
        infoText.className = 'popup-setting-subbody open chart-info-subbody';
        const updateDiffFields = (diff) => {
            infoText.innerHTML = '';
            const lv = createSettingTextField({ value: tempData[`lv_${diff}`], labelText: t('popup.chartInfo.levelLabel'), assign: `lv_${diff}`, data: tempData, ref: inputRefs });
            const des = createSettingTextField({ value: tempData[`des_${diff}`], labelText: t('popup.chartInfo.designerDiffLabel'), assign: `des_${diff}`, data: tempData, ref: inputRefs });
            infoText.append(lv.wrapper, des.wrapper);
        };

        diffContainer.appendChild(dropdownRow);
        diffContainer.appendChild(infoText);

        // 初始觸發一次，帶入目前的 select 值
        updateDiffFields(diffSelect.value);

        // 自訂指令
        const excludedKeys = new Set(["title", "artist", "des", "first", "difficulty"]);
        const insVal = Object.keys(tempData)
            .filter(key => !excludedKeys.has(key) && !key.startsWith('lv_') && !key.startsWith('des_') && !key.startsWith('inote_'))
            .map(key => `&${key} = ${tempData[key]}`)
            .join("\n");
        const customDetails = document.createElement('details');
        customDetails.className = 'chart-info-custom-details';
        const customSummary = document.createElement('summary');
        customSummary.className = 'chart-info-custom-summary';
        customSummary.textContent = t('popup.chartInfo.customLabel');
        const customBody = document.createElement('div');
        customBody.className = 'chart-info-custom-body';
        const customTextarea = document.createElement('textarea');
        customTextarea.className = 'popup-setting-input chart-info-textarea';
        customTextarea.rows = 3;
        customTextarea.value = insVal;
        customTextarea.setAttribute('aria-label', t('popup.chartInfo.customLabel'));
        customTextarea.addEventListener('input', () => {
            tempData.custom = customTextarea.value;
        });
        inputRefs.custom = customTextarea;
        customBody.appendChild(customTextarea);
        customDetails.append(customSummary, customBody);
        diffContainer.appendChild(customDetails);

        container.appendChild(imgContainer);
        container.appendChild(diffContainer);
        return container;
    };

    popupWindow({
        title: t('popup.chartInfo.title'),
        customContent: createPopupContent(),
        width: '90%',
        maxWidth: 560,
        maxHeight: '90dvh',
        buttons: [
            {
                text: t('popup.ok'),
                onClick: (closePopup) => {
                    let curMaidata = getMaidata();
                    if (!curMaidata) {
                        curMaidata = {};
                        setMaidata(curMaidata);
                    }
                    // 將 tempData 寫回 maidata
                    Object.assign(curMaidata, tempData);

                    // 處理自訂指令解析
                    if (typeof tempData.custom === 'string') {
                        tempData.custom.split(/\n/).forEach(line => {
                            const match = line.trim().match(/^&?([^=]+)=(.*)$/);
                            if (match) curMaidata[match[1].trim()] = match[2].trim();
                        });
                    }

                    if (tempData.difficulty) {
                        setNowDifficulty(tempData.difficulty);
                        if (typeof changeDifficulty !== 'undefined' && changeDifficulty) {
                            changeDifficulty.value = tempData.difficulty;
                        }
                    }
                    saveMaidata();
                    closePopup();
                },
                hideOnClick: true
            },
            { text: t('popup.cancel'), hideOnClick: true }
        ]
    });
}
