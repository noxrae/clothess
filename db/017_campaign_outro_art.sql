-- ------------------------------------------------------------------
-- 017 -- A picture of its own for the foot of a sale page
--
-- Safe to run twice.
--
-- Until now the closing band at the bottom of a sale page borrowed
-- the header's picture. That is one upload doing two jobs it cannot
-- both do well: the header is a near-full-screen hero, tall and
-- centred, while the foot is a wide letterbox with the copy held to
-- a column down the left. The same file cropped to both ends up with
-- the subject behind the letters at one end or off the frame at the
-- other.
--
-- So the foot gets its own column. It is nullable, and the page falls
-- back to the header picture when it is empty, which is exactly what
-- every campaign saved before this migration will do -- nothing that
-- is live today changes appearance until somebody uploads a second
-- picture on purpose.
-- ------------------------------------------------------------------

alter table campaigns add column if not exists outro_url text;

comment on column campaigns.outro_url is
  'Artwork for the closing band at the foot of the campaign page. A
   wide letterbox crop, around 2400x800. Null means the page reuses
   banner_url, so an older campaign keeps the look it had.';
