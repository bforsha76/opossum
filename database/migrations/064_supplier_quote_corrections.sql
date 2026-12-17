
ALTER TABLE public.supplier_material_prices
 ADD COLUMN supersedes uuid,
 ADD CONSTRAINT price_not_self CHECK (supersedes IS NULL OR supersedes<>id),
 ADD CONSTRAINT price_original_fk FOREIGN KEY (workspace_id,supersedes)
 REFERENCES public.supplier_material_prices(workspace_id,id) ON DELETE RESTRICT,
 ADD CONSTRAINT price_one_correction UNIQUE(workspace_id,supersedes);
CREATE VIEW public.eligible_supplier_quotes AS
 SELECT p.* FROM public.supplier_material_prices p
 WHERE NOT EXISTS (SELECT 1 FROM public.supplier_material_prices n
 WHERE n.workspace_id=p.workspace_id AND n.supersedes=p.id);

-- // OPOSSUM supplier corrections 064
