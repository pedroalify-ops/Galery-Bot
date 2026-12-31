'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  TextDisplayBuilder,
} = require('discord.js');
const ui = require('../../ui');
const storage = require('./storage');
const { renderDocumentContainer, collectAssetFiles } = require('./renderer');
const { computeStats, normalizeHexColor, validateBlock, validateMessage } = require('./validator');
const {
  addItemSelect,
  editItemSelect,
  mainEditorButtons,
  blockActionButtons,
} = require('./components');
const {
  buildBlockModal,
  buildColorModal,
  parseBlockModalSubmission,
} = require('./modals');
const { publishCategoryPanel } = require('./publisher');

function t(content) {
  return new TextDisplayBuilder().setContent(String(content));
}



 
 
function countComponentsJson(node) {
  if (!node || typeof node !== 'object') return 0;
  let total = typeof node.type === 'number' ? 1 : 0;
  if (Array.isArray(node.components)) {
    for (const child of node.components) total += countComponentsJson(child);
  }
  if (node.accessory) total += countComponentsJson(node.accessory);
  return total;
}

 
function countTextJson(node) {
  if (!node || typeof node !== 'object') return 0;
  let total = node.type === 10 ? Array.from(String(node.content || '')).length : 0;
  if (Array.isArray(node.components)) {
    for (const child of node.components) total += countTextJson(child);
  }
  if (node.accessory) total += countTextJson(node.accessory);
  return total;
}

const DISCORD_MAX_COMPONENTS = 40;
const DISCORD_MAX_TEXT = 4000;





 
function buildEditorPayload({
  guildId,
  adminId,
  categoryId,
  categoryLabel,
  fallbackColor = '#610D8B',
  fixedNote = 'Os componentes funcionais do painel entram sempre no fim.',
  fixedComponents = 3,
  notice = null,
  selectedBlockId = null,
  canSend = true,
}) {
  const draft = storage.getOrCreateDraft(guildId, adminId, categoryId);
  const blocks = draft.doc.blocks;
  const stats = computeStats(blocks, { fixedComponents });
  const statusLabel = draft.dirty ? 'alterações pendentes (não salvas)' : 'salvo';

  
  if (selectedBlockId) {
    const selIdx = blocks.findIndex((b) => b.id === selectedBlockId);
    if (selIdx >= 0 && blocks.length > 25) draft.editPage = Math.floor(selIdx / 23);
  }
  const maxPage = blocks.length > 25 ? Math.ceil(blocks.length / 23) - 1 : 0;
  draft.editPage = Math.min(Math.max(0, draft.editPage || 0), maxPage);

  const makeControls = (previewNote) => {
    const controls = new ContainerBuilder()
      .setAccentColor(ui.toColor(draft.doc.color || fallbackColor, 0x610d8b))
      .addTextDisplayComponents(
        
        
        t([
          `**Mensagem Painel · ${categoryLabel} · ${statusLabel}**`,
          fixedNote,
          `-# Blocos ${stats.blocks} · Componentes ${stats.components}/${stats.maxComponents} · Texto ${stats.textChars}/${stats.maxTextChars}`
            + (draft.doc.color ? ` · Cor \`${draft.doc.color}\`` : ' · Cor global'),
        ].join('\n')),
      );

    if (notice) {
      controls.addSeparatorComponents(new SeparatorBuilder().setDivider(false));
      controls.addTextDisplayComponents(t(notice));
    }
    if (previewNote) controls.addTextDisplayComponents(t(previewNote));

    if (stats.overComponentLimit || stats.overTextLimit) {
      controls.addTextDisplayComponents(
        t('⚠️ **Atenção:** a mensagem ultrapassou os limites do Discord. Remova ou encurte blocos antes de enviar.'),
      );
    }

    controls.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
    controls.addActionRowComponents(addItemSelect(categoryId));
    controls.addActionRowComponents(
      editItemSelect(categoryId, blocks, { page: draft.editPage, selectedId: selectedBlockId }),
    );

    if (selectedBlockId) {
      const idx = blocks.findIndex((b) => b.id === selectedBlockId);
      if (idx >= 0) {
        controls.addSeparatorComponents(new SeparatorBuilder().setDivider(false));
        controls.addTextDisplayComponents(t(`Editando bloco **#${idx + 1}** (\`${blocks[idx].type}\`):`));
        controls.addActionRowComponents(
          blockActionButtons(categoryId, selectedBlockId, idx, blocks.length),
        );
      }
    }

    controls.addActionRowComponents(
      mainEditorButtons(categoryId, {
        dirty: draft.dirty,
        canSend: canSend && !stats.overComponentLimit && !stats.overTextLimit,
      }),
    );
    return controls;
  };

  
  let shown = blocks.length;
  let preview;
  let controls;
  for (;;) {
    const previewNote = shown < blocks.length
      ? `-# Pré-visualização mostrando ${shown} de ${blocks.length} blocos (limite do Discord para esta tela). Nada foi removido: a mensagem enviada terá todos os blocos.`
      : null;
    preview = renderDocumentContainer(
      { ...draft.doc, blocks: blocks.slice(0, shown) },
      { fallbackColor, preview: true },
    );
    controls = makeControls(previewNote);
    const pj = preview.toJSON();
    const cj = controls.toJSON();
    const fits = countComponentsJson(pj) + countComponentsJson(cj) <= DISCORD_MAX_COMPONENTS
      && countTextJson(pj) + countTextJson(cj) <= DISCORD_MAX_TEXT;
    if (fits || shown === 0) break;
    shown -= 1;
  }

  
  
  return {
    components: [preview, controls],
    flags: MessageFlags.IsComponentsV2,
    files: collectAssetFiles(blocks.slice(0, shown)),
    attachments: [],
  };
}

function confirmDiscardPayload(categoryId, categoryLabel) {
  const box = new ContainerBuilder()
    .setAccentColor(0xfaa61a)
    .addTextDisplayComponents(
      t(`### Alterações pendentes · ${categoryLabel}`),
      t('Você tem alterações não salvas nesta mensagem. Deseja salvar antes de voltar ou descartar?'),
    )
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`editor:save-and-back:${categoryId}`)
          .setLabel('Salvar e voltar')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`editor:discard-and-back:${categoryId}`)
          .setLabel('Descartar')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`editor:resume:${categoryId}`)
          .setLabel('Continuar editando')
          .setStyle(ButtonStyle.Secondary),
      ),
    );
  return {
    components: [box],
    flags: MessageFlags.IsComponentsV2,
  };
}




 
async function handleEditorInteractionInner(interaction, ctx) {
  const customId = interaction.customId || '';
  if (!customId.startsWith('editor:')) return false;

  const parts = customId.split(':');
  const action = parts[1];
  const categoryId = parts[2];
  const guildId = interaction.guildId || 'global';
  const adminId = interaction.user.id;
  const meta = ctx.getCategoryMeta(guildId, categoryId);
  const categoryLabel = meta ? meta.label : categoryId;
  const fallbackColor = ctx.getGlobalColor(guildId);
  const canSend = Boolean(meta && meta.panelChannelId);
  const fixedComponents = meta?.fixedComponents ?? 3;

  const render = (extra = {}) => buildEditorPayload({
    guildId,
    adminId,
    categoryId,
    categoryLabel,
    fallbackColor,
    fixedNote: meta?.fixedNote,
    fixedComponents,
    canSend,
    ...extra,
  });

  
  if (interaction.isStringSelectMenu() && action === 'add') {
    const blockType = interaction.values[0];

    if (blockType === 'reset') {
      const draft = storage.getOrCreateDraft(guildId, adminId, categoryId);
      storage.mutateDraft(draft, (doc) => {
        doc.blocks = [];
        doc.color = null;
      });
      await interaction.update(render({
        notice: '🧹 Mensagem resetada na pré-visualização. Nada foi salvo ainda: **Salvar** confirma ou **Voltar › Descartar** desfaz.',
      }));
      return true;
    }

    const modal = buildBlockModal(categoryId, blockType, null);
    if (!modal) return true;
    await interaction.showModal(modal);
    return true;
  }

  
  if (interaction.isStringSelectMenu() && action === 'edit-select') {
    const blockId = interaction.values[0];
    if (blockId === '__none__') {
      await interaction.deferUpdate();
      return true;
    }
    if (blockId === '__prev__' || blockId === '__next__') {
      const draft = storage.getOrCreateDraft(guildId, adminId, categoryId);
      draft.editPage = Math.max(0, (draft.editPage || 0) + (blockId === '__next__' ? 1 : -1));
      await interaction.update(render());
      return true;
    }
    await interaction.update(render({ selectedBlockId: blockId }));
    return true;
  }

  
  if (interaction.isModalSubmit() && action === 'color-modal') {
    const raw = interaction.fields.getTextInputValue('color').trim();
    const draft = storage.getOrCreateDraft(guildId, adminId, categoryId);

    if (!raw) {
      storage.mutateDraft(draft, (doc) => { doc.color = null; });
      await interaction.update(render({ notice: '🎨 Cor restaurada para a cor global.' }));
      return true;
    }

    const normalized = normalizeHexColor(raw);
    if (!normalized) {
      await interaction.reply(ui.payload(
        ui.container({ color: 0xed4245, title: 'Cor inválida', description: 'Use o formato HEX `#RRGGBB`, por exemplo `#610D8B`.' }),
        { ephemeral: true },
      ));
      return true;
    }

    storage.mutateDraft(draft, (doc) => { doc.color = normalized; });
    await interaction.update(render({ notice: `🎨 Cor alterada para \`${normalized}\`.` }));
    return true;
  }

  
  if (interaction.isModalSubmit() && action === 'modal') {
    const mode = parts[3]; 
    const target = parts[4]; 
    const draft = storage.getOrCreateDraft(guildId, adminId, categoryId);

    
    await interaction.deferUpdate();
    const respond = (extra) => interaction.editReply(render(extra));

    try {
      let blockType = target;
      let existingIndex = -1;
      if (mode === 'edit') {
        existingIndex = draft.doc.blocks.findIndex((b) => b.id === target);
        if (existingIndex < 0) {
          await respond({ notice: '⚠️ Esse bloco foi removido ou a sessão mudou.' });
          return true;
        }
        blockType = draft.doc.blocks[existingIndex].type;
      }

      const existing = existingIndex >= 0 ? draft.doc.blocks[existingIndex] : null;
      const parsed = await parseBlockModalSubmission(blockType, interaction.fields, existing);
      const errors = validateBlock(parsed);
      if (errors.length) {
        await respond({ notice: `⚠️ ${errors.join(' ')}` });
        return true;
      }

      let selectedBlockId = null;
      storage.mutateDraft(draft, (doc) => {
        if (mode === 'edit' && existingIndex >= 0) {
          const block = { ...parsed, id: doc.blocks[existingIndex].id };
          doc.blocks[existingIndex] = block;
          selectedBlockId = block.id;
          
          if (block.type === 'gallery' && existing && existing.position !== block.position) {
            doc.blocks.splice(existingIndex, 1);
            if (block.position === 'bottom') doc.blocks.push(block);
            else doc.blocks.unshift(block);
          }
        } else {
          const block = { ...parsed, id: storage.newBlockId() };
          if (block.type === 'gallery' && block.position === 'top') doc.blocks.unshift(block);
          else doc.blocks.push(block);
          selectedBlockId = block.id;
        }
      });

      await respond({
        selectedBlockId,
        notice: mode === 'edit' ? 'Bloco atualizado na pré-visualização.' : 'Bloco adicionado à pré-visualização.',
      });
    } catch (error) {
      console.error('[EDITOR] Falha ao processar o modal:', error.message);
      await respond({ notice: `⚠️ ${error.message}` }).catch(() => undefined);
    }
    return true;
  }

  
  if (interaction.isButton()) {
    if (action === 'resume') {
      await interaction.update(render());
      return true;
    }

    if (action === 'color') {
      const draft = storage.getOrCreateDraft(guildId, adminId, categoryId);
      await interaction.showModal(buildColorModal(categoryId, draft.doc.color || ''));
      return true;
    }

    if (action === 'back') {
      const draft = storage.getDraft(guildId, adminId, categoryId);
      if (draft && draft.dirty) {
        await interaction.update(confirmDiscardPayload(categoryId, categoryLabel));
        return true;
      }
      storage.discardDraft(guildId, adminId, categoryId);
      await ctx.returnToCategory(interaction, categoryId);
      return true;
    }

    if (action === 'discard-and-back') {
      storage.discardDraft(guildId, adminId, categoryId);
      await ctx.returnToCategory(interaction, categoryId);
      return true;
    }

    if (action === 'save-and-back') {
      try {
        storage.commitDraft(guildId, adminId, categoryId);
        storage.discardDraft(guildId, adminId, categoryId);
        await ctx.onSaved?.(guildId, categoryId, adminId);
        await ctx.returnToCategory(interaction, categoryId);
      } catch (error) {
        await interaction.update(render({ notice: `⚠️ ${error.message}` }));
      }
      return true;
    }

    if (action === 'save') {
      const draft = storage.getOrCreateDraft(guildId, adminId, categoryId);
      const check = validateMessage(draft.doc, { fixedComponents });
      if (!check.valid) {
        await interaction.update(render({ notice: `⚠️ ${check.errors.join(' ')}` }));
        return true;
      }
      try {
        storage.commitDraft(guildId, adminId, categoryId);
        await ctx.onSaved?.(guildId, categoryId, adminId);
        await interaction.update(render({ notice: 'Alterações salvas com sucesso.' }));
      } catch (error) {
        await interaction.update(render({ notice: `⚠️ ${error.message}` }));
      }
      return true;
    }

    if (action === 'send') {
      if (!meta || !meta.panelChannelId) {
        await interaction.update(render({ notice: '⚠️ Defina o **Canal do painel** na categoria antes de enviar.' }));
        return true;
      }
      try {
        const draft = storage.getOrCreateDraft(guildId, adminId, categoryId);
        if (draft.dirty) {
          await interaction.update(render({
            notice: '⚠️ Há alterações não salvas. Clique em **Salvar** primeiro; o **Enviar** publica somente a versão salva e não altera as configurações.',
          }));
          return true;
        }
        const saved = storage.getSaved(guildId, categoryId);
        const result = await publishCategoryPanel({
          client: interaction.client,
          guildId,
          categoryId,
          channelId: meta.panelChannelId,
          fallbackColor,
          fixedRows: ctx.getFixedRows(categoryId),
          fixedComponents,
          doc: saved,
        });
        await ctx.onPublished?.(guildId, categoryId, adminId, result);
        await interaction.update(render({
          notice: result.action === 'updated'
            ? `Painel atualizado em <#${result.channel.id}>.`
            : `Painel publicado em <#${result.channel.id}>.`,
        }));
      } catch (error) {
        await interaction.update(render({ notice: `⚠️ Falha ao enviar: ${error.message}` }));
      }
      return true;
    }

    
    const blockId = parts[3];
    const draft = storage.getOrCreateDraft(guildId, adminId, categoryId);
    const idx = draft.doc.blocks.findIndex((b) => b.id === blockId);

    if (action === 'block-edit') {
      if (idx < 0) {
        await interaction.update(render({ notice: '⚠️ Bloco não encontrado.' }));
        return true;
      }
      const block = draft.doc.blocks[idx];
      const modal = buildBlockModal(categoryId, block.type, block);
      if (modal) await interaction.showModal(modal);
      return true;
    }

    if (idx < 0) {
      await interaction.update(render({ notice: '⚠️ Bloco não encontrado.' }));
      return true;
    }

    if (action === 'block-dup') {
      let copyId = null;
      storage.mutateDraft(draft, (doc) => {
        copyId = storage.newBlockId();
        const copy = { ...JSON.parse(JSON.stringify(doc.blocks[idx])), id: copyId };
        doc.blocks.splice(idx + 1, 0, copy);
      });
      await interaction.update(render({ selectedBlockId: copyId, notice: 'Bloco duplicado.' }));
      return true;
    }

    if (action === 'block-up' && idx > 0) {
      storage.mutateDraft(draft, (doc) => {
        const [item] = doc.blocks.splice(idx, 1);
        doc.blocks.splice(idx - 1, 0, item);
      });
      await interaction.update(render({ selectedBlockId: blockId, notice: 'Bloco movido para cima.' }));
      return true;
    }

    if (action === 'block-down' && idx < draft.doc.blocks.length - 1) {
      storage.mutateDraft(draft, (doc) => {
        const [item] = doc.blocks.splice(idx, 1);
        doc.blocks.splice(idx + 1, 0, item);
      });
      await interaction.update(render({ selectedBlockId: blockId, notice: 'Bloco movido para baixo.' }));
      return true;
    }

    if (action === 'block-del') {
      storage.mutateDraft(draft, (doc) => {
        doc.blocks.splice(idx, 1);
      });
      await interaction.update(render({ selectedBlockId: null, notice: 'Bloco excluído.' }));
      return true;
    }
  }

  return false;
}



const GUARDED_ACTIONS = new Set([
  'save', 'send', 'save-and-back', 'discard-and-back',
  'block-dup', 'block-up', 'block-down', 'block-del',
]);
const REPEAT_WINDOW_MS = 1200;
const inFlight = new Set();
const lastRun = new Map();

async function handleEditorInteraction(interaction, ctx) {
  const customId = interaction.customId || '';
  if (!customId.startsWith('editor:')) return false;

  const parts = customId.split(':');
  const action = parts[1];
  const guarded = interaction.isButton() && GUARDED_ACTIONS.has(action);
  if (!guarded) return handleEditorInteractionInner(interaction, ctx);

  
  const lockKey = `${interaction.guildId || 'global'}:${interaction.user.id}:${parts[2]}`;
  const repeatKey = `${lockKey}:${customId}`;
  const now = Date.now();

  if (inFlight.has(lockKey) || now - (lastRun.get(repeatKey) || 0) < REPEAT_WINDOW_MS) {
    try {
      if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate();
    } catch {
      
    }
    return true;
  }

  inFlight.add(lockKey);
  lastRun.set(repeatKey, now);
  try {
    return await handleEditorInteractionInner(interaction, ctx);
  } finally {
    inFlight.delete(lockKey);
    lastRun.set(repeatKey, Date.now());
    if (lastRun.size > 500) {
      const cutoff = Date.now() - 60_000;
      for (const [key, at] of lastRun) if (at < cutoff) lastRun.delete(key);
    }
  }
}

module.exports = {
  buildEditorPayload,
  handleEditorInteraction,
};
