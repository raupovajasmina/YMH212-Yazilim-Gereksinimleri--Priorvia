-- Ekip rolleri PM / MEMBER / VIEWER olarak sabitlendi.
-- Eski 'OWNER' rolündeki (ekibi kuran) üyeler Proje Yöneticisi (PM) olur.
-- Şema değişmez: TeamMember.role String, varsayılanı "MEMBER".
UPDATE "TeamMember" SET "role" = 'PM' WHERE "role" = 'OWNER';
