-- PRE-82: per-page SEO and social-share settings (approved by Jian, 2026-12-24).
-- One nullable jsonb column, same shape of change as 0010's layout_mode: NULL
-- means "no settings", so every existing row keeps its meaning with zero data
-- change. The shape is validated by @prefab/schema's PageSeoSchema, not here
-- (same division of labour as blocks.props). RLS on pages already keys on
-- site_id and covers the new column.

ALTER TABLE pages ADD COLUMN seo jsonb;
