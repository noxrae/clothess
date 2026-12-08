-- ------------------------------------------------------------------
-- 018 -- The sale's name as artwork, where a typeface will not do
--
-- Safe to run twice.
--
-- The name of a sale is set in type, and for nearly every sale that is
-- right: the admin types a title, the theme sets it, and it is legible
-- at every width with no file to manage.
--
-- Some sales are named after something that already has a logo --
-- usually one the shop has been given, licensed, or had drawn for it.
-- No arrangement of a web font reproduces a drawn logo, and trying is
-- how a page ends up with type that is nearly right, which looks worse
-- than type that is plainly its own thing.
--
-- So a sale may carry a picture of its name. It is nullable and it is
-- a replacement, not an addition: when it is set the hero shows the
-- picture INSTEAD of the typeset title, and the typed title becomes
-- the picture's alt text, so the page still says what it is to a
-- reader who cannot see it and to a search engine. Every campaign
-- saved before this migration has it null and is unchanged.
--
-- What goes in it is the shop's decision, exactly as it is for
-- banner_url and outro_url. The shop is responsible for holding the
-- rights to any logo it uploads here; a name or a logo belonging to
-- somebody else does not become usable because there is a field for
-- it.
-- ------------------------------------------------------------------

alter table campaigns add column if not exists title_url text;

comment on column campaigns.title_url is
  'Artwork for the sale name in the hero, used instead of the typeset
   title. Transparent PNG or SVG, wide rather than tall, around
   1600px across. Null means the title is set in type, which is the
   normal case. The typed title is still required -- it becomes this
   picture''s alt text. The shop is responsible for the rights to
   whatever it uploads here.';
