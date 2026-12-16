import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ApiRequestLike, ApiResponseLike } from './_aiHandlers.js';
import { requireAdminAuth } from './_adminAuth.js';

interface MediaInputItem {
  id: string;
  url: string;
  width?: number;
  height?: number;
  caption?: string;
  isCover?: boolean;
  createdAt?: number;
}

interface NovelSyncBody {
  action?: 'capabilities' | 'inspect' | 'prepare_overwrite' | 'upsert_chapters' | 'upload_image';
  novel?: {
    id: string;
    title: string;
    chineseTitle?: string;
    author?: string;
    realmTag?: string;
    synopsis?: string;
    coverImage?: string | null;
    coverWidth?: number | null;
    coverHeight?: number | null;
    media?: MediaInputItem[];
    novelSlug?: string | null;
    sourceUrl?: string | null;
    isPublished?: boolean;
    updatedAt?: number;
  };
  targetCloudNovelId?: string;
  targetOwnerUserId?: string;
  keepChapterIds?: string[];
  novelId?: string;
  ownerUserId?: string;
  novelSlug?: string | null;
  fileName?: string;
  dataUrl?: string;
  chapters?: Array<{
    id: string;
    number: number;
    title: string;
    rawText: string;
    translatedText: string;
    rawChapterId?: number | null;
    sourceUrl?: string | null;
    updatedAt?: number;
  }>;
  novelProfile?: unknown;
}

function isMissingSchemaError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const msg = (err.message || '').toLowerCase();
  return (
    err.code === '42703' ||
    err.code === '42P01' ||
    err.code === 'PGRST204' ||
    err.code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

function decodeImageDataUrl(dataUrl: string): { buffer: Buffer; mimeType: string; ext: string } {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
  if (!match) {
    throw new Error('Dữ liệu ảnh base64 không hợp lệ.');
  }
  const mimeType = match[1].toLowerCase();
  const ext = mimeType.includes('webp')
    ? 'webp'
    : mimeType.includes('png')
    ? 'png'
    : mimeType.includes('gif')
    ? 'gif'
    : 'jpg';
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 6 * 1024 * 1024) {
    throw new Error('Dung lượng ảnh sau nén vượt quá giới hạn 6MB.');
  }
  return { buffer, mimeType, ext };
}

function getServerSupabaseUrl(): string {
  const raw =
    process.env.SUPABASE_URL?.trim() ||
    process.env.VITE_SUPABASE_URL?.trim() ||
    '';
  if (!raw) return '';
  try {
    return new URL(raw).origin;
  } catch {
    return '';
  }
}

function getServiceRoleClient(): SupabaseClient | null {
  const url = getServerSupabaseUrl();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function parseBody(req: ApiRequestLike): NovelSyncBody {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as NovelSyncBody;
    } catch {
      return {};
    }
  }
  return typeof req.body === 'object' ? (req.body as NovelSyncBody) : {};
}

async function resolveDefaultOwnerUserId(client: SupabaseClient): Promise<string | null> {
  const explicitUid = process.env.ADMIN_SUPABASE_USER_ID?.trim();
  if (explicitUid) return explicitUid;

  const { data: existingNovel } = await client
    .from('novels')
    .select('user_id')
    .limit(1)
    .maybeSingle();
  if (existingNovel?.user_id) {
    return String(existingNovel.user_id);
  }

  const { data: usersPage, error } = await client.auth.admin.listUsers({
    page: 1,
    perPage: 1,
  });
  if (!error && usersPage?.users?.[0]?.id) {
    return usersPage.users[0].id;
  }

  return null;
}

export async function handleNovelSyncRequest(
  req: ApiRequestLike,
  res: ApiResponseLike
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const session = requireAdminAuth(req, res);
  if (!session) return;

  const body = parseBody(req);
  const action = body.action || 'capabilities';
  const adminClient = getServiceRoleClient();

  if (action === 'capabilities') {
    res.status(200).json({
      serverSyncAvailable: Boolean(adminClient),
    });
    return;
  }

  if (!adminClient) {
    res.status(501).json({
      error: 'Máy chủ chưa cấu hình SUPABASE_SERVICE_ROLE_KEY. Vui lòng đồng bộ qua tài khoản Supabase ở Đám mây.',
      code: 'SERVER_SYNC_UNAVAILABLE',
    });
    return;
  }

  try {
    if (action === 'inspect') {
      const novel = body.novel;
      if (!novel?.id || !novel?.title) {
        res.status(400).json({ error: 'Thiếu thông tin truyện cần kiểm tra.' });
        return;
      }

      const { data: allNovels, error: listErr } = await adminClient
        .from('novels')
        .select('id, user_id, title, novel_slug, updated_at')
        .order('updated_at', { ascending: false });

      if (listErr) {
        res.status(500).json({ error: listErr.message });
        return;
      }

      const rows = (allNovels || []) as Array<{
        id: string;
        user_id: string;
        title: string;
        novel_slug?: string | null;
        updated_at: number;
      }>;

      const normTitle = novel.title.trim().toLowerCase();
      const normSlug = (novel.novelSlug || '').trim().toLowerCase();

      let matched: (typeof rows)[number] | undefined = rows.find((r) => r.id === novel.id);
      let matchedBy: 'id' | 'slug' | 'title' | undefined = matched ? 'id' : undefined;

      if (!matched && normSlug) {
        matched = rows.find(
          (r) => (r.novel_slug || '').trim().toLowerCase() === normSlug
        );
        if (matched) matchedBy = 'slug';
      }

      if (!matched && normTitle) {
        matched = rows.find((r) => r.title.trim().toLowerCase() === normTitle);
        if (matched) matchedBy = 'title';
      }

      if (!matched) {
        res.status(200).json({ exists: false });
        return;
      }

      const { count, error: cntErr } = await adminClient
        .from('chapters')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', matched.user_id)
        .eq('novel_id', matched.id);

      if (cntErr) {
        res.status(500).json({ error: cntErr.message });
        return;
      }

      res.status(200).json({
        exists: true,
        matchedBy,
        cloudNovelId: matched.id,
        cloudOwnerUserId: matched.user_id,
        cloudTitle: matched.title,
        cloudChapterCount: count ?? 0,
        cloudUpdatedAt: Number(matched.updated_at) || undefined,
      });
      return;
    }

    if (action === 'upload_image') {
      const targetNovelId = (body.novelId || 'common').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'common';
      const dataUrl = body.dataUrl?.trim() || '';
      if (!dataUrl) {
        res.status(400).json({ error: 'Thiếu dữ liệu ảnh để tải lên Storage.' });
        return;
      }

      const ownerUserId =
        body.ownerUserId?.trim() || (await resolveDefaultOwnerUserId(adminClient));
      if (!ownerUserId) {
        res.status(400).json({
          error:
            'Supabase chưa có tài khoản nào trong auth.users để lưu ảnh truyện. Hãy đăng nhập 1 tài khoản ở mục Đám mây trước.',
        });
        return;
      }

      const { buffer, mimeType, ext } = decodeImageDataUrl(dataUrl);
      await adminClient.storage.createBucket('novel-covers', { public: true }).catch(() => {});

      const safeTag = (body.fileName || `img-${Date.now()}`)
        .replace(/[^a-zA-Z0-9_.-]/g, '')
        .slice(0, 60) || `img-${Date.now()}`;
      const objectPath = `${ownerUserId}/${targetNovelId}/${safeTag}.${ext}`;

      const { error: uploadErr } = await adminClient.storage
        .from('novel-covers')
        .upload(objectPath, buffer, {
          contentType: mimeType,
          upsert: true,
        });

      if (uploadErr) {
        res.status(500).json({ error: `Lỗi upload ảnh lên Storage: ${uploadErr.message}` });
        return;
      }

      const { data: pubData } = adminClient.storage
        .from('novel-covers')
        .getPublicUrl(objectPath);

      res.status(200).json({
        publicUrl: pubData.publicUrl,
        ownerUserId,
      });
      return;
    }

    if (action === 'prepare_overwrite') {
      const novel = body.novel;
      if (!novel?.id || !novel?.title) {
        res.status(400).json({ error: 'Thiếu thông tin truyện để đồng bộ.' });
        return;
      }

      const targetNovelId = body.targetCloudNovelId?.trim() || novel.id;
      const ownerUserId =
        body.targetOwnerUserId?.trim() || (await resolveDefaultOwnerUserId(adminClient));

      if (!ownerUserId) {
        res.status(400).json({
          error:
            'Supabase chưa có tài khoản nào trong auth.users để gắn quyền sở hữu truyện. Vui lòng tạo hoặc đăng nhập 1 tài khoản trong mục Đám mây trước.',
        });
        return;
      }

      const now = Date.now();
      const baseNovelPayload = {
        id: targetNovelId,
        user_id: ownerUserId,
        title: novel.title,
        chinese_title: novel.chineseTitle || '',
        author: novel.author || '',
        realm_tag: novel.realmTag || 'Tiên Hiệp',
        synopsis: novel.synopsis || '',
        cover_image: novel.coverImage || null,
        novel_slug: novel.novelSlug || null,
        source_url: novel.sourceUrl || null,
        source_table: novel.novelSlug ? 'chapter_raw' : 'manual',
        is_published: novel.isPublished ?? true,
        updated_at: now,
      };

      let { error: novelErr } = await adminClient.from('novels').upsert(
        {
          ...baseNovelPayload,
          cover_width: typeof novel.coverWidth === 'number' ? novel.coverWidth : null,
          cover_height: typeof novel.coverHeight === 'number' ? novel.coverHeight : null,
        },
        { onConflict: 'user_id,id' }
      );
      if (novelErr && isMissingSchemaError(novelErr)) {
        const retry = await adminClient.from('novels').upsert(baseNovelPayload, {
          onConflict: 'user_id,id',
        });
        novelErr = retry.error;
      }
      if (novelErr) {
        res.status(500).json({ error: `Lỗi ghi bảng novels: ${novelErr.message}` });
        return;
      }

      if (Array.isArray(novel.media)) {
        const mediaRows = novel.media
          .filter((m) => m?.id && m?.url)
          .map((m, idx) => ({
            id: m.id,
            novel_id: targetNovelId,
            user_id: ownerUserId,
            image_url: m.url,
            width: typeof m.width === 'number' ? m.width : null,
            height: typeof m.height === 'number' ? m.height : null,
            caption: m.caption || '',
            is_cover: Boolean(m.isCover),
            sort_order: idx,
            created_at: m.createdAt || now,
          }));

        const { error: delMediaErr } = await adminClient
          .from('novel_media')
          .delete()
          .eq('user_id', ownerUserId)
          .eq('novel_id', targetNovelId);

        if (!delMediaErr || !isMissingSchemaError(delMediaErr)) {
          if (mediaRows.length > 0) {
            const { error: insMediaErr } = await adminClient
              .from('novel_media')
              .upsert(mediaRows, { onConflict: 'user_id,novel_id,id' });
            if (insMediaErr && !isMissingSchemaError(insMediaErr)) {
              res.status(500).json({ error: `Lỗi ghi bảng novel_media: ${insMediaErr.message}` });
              return;
            }
          }
        }
      }

      // Fetch all existing chapter IDs on DB for this novel to clean up any deleted chapters
      const keepSet = new Set(Array.isArray(body.keepChapterIds) ? body.keepChapterIds : []);
      const staleIds: string[] = [];
      let from = 0;
      const pageSize = 1000;
      while (true) {
        const { data: idRows, error: idErr } = await adminClient
          .from('chapters')
          .select('id')
          .eq('user_id', ownerUserId)
          .eq('novel_id', targetNovelId)
          .range(from, from + pageSize - 1);

        if (idErr) {
          res.status(500).json({ error: `Lỗi kiểm tra chương cũ: ${idErr.message}` });
          return;
        }
        const batch = (idRows || []) as Array<{ id: string }>;
        for (const row of batch) {
          if (!keepSet.has(row.id)) staleIds.push(row.id);
        }
        if (batch.length < pageSize) break;
        from += pageSize;
      }

      let chaptersDeleted = 0;
      for (let i = 0; i < staleIds.length; i += 100) {
        const slice = staleIds.slice(i, i + 100);
        const { error: delErr } = await adminClient
          .from('chapters')
          .delete()
          .eq('user_id', ownerUserId)
          .eq('novel_id', targetNovelId)
          .in('id', slice);
        if (delErr) {
          res.status(500).json({ error: `Lỗi xóa chương cũ: ${delErr.message}` });
          return;
        }
        chaptersDeleted += slice.length;
      }

      if (body.novelProfile && typeof body.novelProfile === 'object') {
        await adminClient.from('novel_profiles').upsert(
          {
            user_id: ownerUserId,
            novel_id: targetNovelId,
            profile: body.novelProfile,
            updated_at: now,
          },
          { onConflict: 'user_id,novel_id' }
        );
      }

      res.status(200).json({
        targetNovelId,
        ownerUserId,
        chaptersDeleted,
        syncedAt: now,
      });
      return;
    }

    if (action === 'upsert_chapters') {
      const targetNovelId = body.novelId?.trim();
      const ownerUserId = body.ownerUserId?.trim();
      const chapters = Array.isArray(body.chapters) ? body.chapters : [];
      if (!targetNovelId || !ownerUserId) {
        res.status(400).json({ error: 'Thiếu novelId hoặc ownerUserId.' });
        return;
      }

      const now = Date.now();
      const rows = chapters.map((ch) => ({
        id: ch.id,
        novel_id: targetNovelId,
        user_id: ownerUserId,
        number: ch.number,
        title: ch.title,
        raw_text: ch.rawText || '',
        translated_text: ch.translatedText || '',
        novel_slug: body.novelSlug || null,
        chapter_index: ch.number,
        raw_chapter_id: typeof ch.rawChapterId === 'number' ? ch.rawChapterId : null,
        source_url: ch.sourceUrl || null,
        updated_at: ch.updatedAt || now,
      }));

      if (rows.length > 0) {
        const { error: chErr } = await adminClient.from('chapters').upsert(rows, {
          onConflict: 'user_id,novel_id,id',
        });
        if (chErr) {
          res.status(500).json({ error: `Lỗi ghi chương: ${chErr.message}` });
          return;
        }
      }

      res.status(200).json({ upserted: rows.length });
      return;
    }

    res.status(400).json({ error: 'Action không hợp lệ.' });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi máy chủ khi đồng bộ truyện.',
    });
  }
}
