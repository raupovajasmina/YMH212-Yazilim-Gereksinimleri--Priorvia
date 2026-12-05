import request from 'supertest';
import { csvCell, slugify } from '../src/projects/project-export.service';
import { bodyOf, E2eContext, TestUser } from './e2e-helpers';

describe('Proje dışa aktarma (e2e)', () => {
  let ctx: E2eContext;
  let pm: TestUser;
  let viewer: TestUser;
  let outsider: TestUser;
  let projectId: string;

  beforeAll(async () => {
    ctx = await E2eContext.create();
    [pm, viewer, outsider] = await Promise.all(
      ['pm', 'viewer', 'outsider'].map((n) => ctx.register(n)),
    );
    const teamId = bodyOf<{ id: string }>(
      await ctx.call('post', '/teams', pm, { name: 'Ekip' }),
    ).id;
    await ctx.call('post', `/teams/${teamId}/invite`, pm, {
      email: viewer.email,
      role: 'VIEWER',
    });
    projectId = bodyOf<{ id: string }>(
      await ctx.call('post', '/projects', pm, {
        name: 'Ödev Planı',
        teamId,
      }),
    ).id;
    await ctx.call('post', '/tasks', pm, {
      projectId,
      title: 'Şema; "taslak"',
      description: 'satır 1\nsatır 2',
      priority: 'HIGH',
      dueDate: '2026-12-20T00:00:00.000Z',
      assigneeId: pm.id,
    });
    await ctx.call('post', '/tasks', pm, {
      projectId,
      title: '=HYPERLINK("http://x")',
      status: 'DONE',
    });
    const archived = bodyOf<{ id: string }>(
      await ctx.call('post', '/tasks', pm, {
        projectId,
        title: 'Arşivlik',
        status: 'DONE',
      }),
    ).id;
    await ctx.call('post', `/tasks/${archived}/approve`, pm);
  });

  afterAll(() => ctx.close());

  it('CSV: UTF-8 BOM, ";" ayırıcı, Türkçe etiketler, indirme başlıkları', async () => {
    const res = await request(ctx.app.getHttpServer())
      .get(`/api/projects/${projectId}/export?format=csv`)
      .set('Authorization', `Bearer ${viewer.token}`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    const date = new Date().toISOString().slice(0, 10);
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="odev-plani-${date}.csv"; filename*=UTF-8''odev-plani-${date}.csv`,
    );

    const raw = res.body as Buffer;
    expect([...raw.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = raw.toString('utf8').slice(1);
    const lines = text.split('\r\n');
    expect(lines[0]).toBe(
      'Başlık;Açıklama;Durum;Öncelik;Teslim Tarihi;Atanan;Atanan E-posta;Oluşturan;Oluşturulma;Arşivlendi;Arşiv Onayı Bekliyor',
    );
    expect(text).toContain(
      `"Şema; ""taslak""";"satır 1\nsatır 2";Yapılacak;Yüksek;2026-12-20;pm;${pm.email};pm;`,
    );
    // formül olarak çalışmaz
    expect(text).toContain(`"'=HYPERLINK(""http://x"")";;Tamamlandı;Orta;`);
    // arşivdeki görev de dışa aktarılır, arşiv tarihiyle
    expect(text).toMatch(
      /\nArşivlik;;Tamamlandı;Orta;;;;pm;[\d-]+;\d{4}-\d{2}-\d{2};Hayır/,
    );
  });

  it('JSON: proje bilgisi ve ham değerlerle görevler; varsayılan biçim CSV', async () => {
    const res = await ctx.call(
      'get',
      `/projects/${projectId}/export?format=json`,
      pm,
    );
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="odev-plani-[\d-]+\.json"/,
    );
    const data = JSON.parse(res.text) as {
      project: { id: string; name: string };
      tasks: { title: string; status: string; archivedAt: string | null }[];
    };
    expect(data.project).toMatchObject({ id: projectId, name: 'Ödev Planı' });
    expect(data.tasks).toHaveLength(3);
    expect(data.tasks[0]).toMatchObject({ status: 'TODO', archivedAt: null });
    expect(data.tasks[2].archivedAt).not.toBeNull();

    const def = await ctx.call('get', `/projects/${projectId}/export`, pm);
    expect(def.headers['content-type']).toBe('text/csv; charset=utf-8');
  });

  it('geçersiz biçim 400; ekip dışı 403, olmayan proje 404, girişsiz 401', async () => {
    const bad = await ctx.call(
      'get',
      `/projects/${projectId}/export?format=xlsx`,
      pm,
    );
    expect(bad.status).toBe(400);
    expect(
      (await ctx.call('get', `/projects/${projectId}/export`, outsider)).status,
    ).toBe(403);
    expect((await ctx.call('get', '/projects/yok/export', pm)).status).toBe(
      404,
    );
    expect(
      (await ctx.call('get', `/projects/${projectId}/export`)).status,
    ).toBe(401);
  });

  it('yardımcılar: csvCell ve slugify', () => {
    expect(csvCell('+90 555')).toBe("'+90 555");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('düz metin')).toBe('düz metin');
    expect(slugify('İşçi Ağı Ödevi!')).toBe('isci-agi-odevi');
    expect(slugify('???')).toBe('proje');
  });
});
