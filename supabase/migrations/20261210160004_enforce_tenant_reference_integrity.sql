-- Validate existing rows in the same transaction. A mismatch must abort the
-- upgrade without changing ownership or history.
BEGIN;

ALTER TABLE public.clients
    ADD CONSTRAINT clients_id_agency_key UNIQUE (id, agency_id);

ALTER TABLE public.reports
    ADD CONSTRAINT reports_id_client_key UNIQUE (id, client_id),
    ADD CONSTRAINT reports_client_agency_fkey
        FOREIGN KEY (client_id, agency_id)
        REFERENCES public.clients (id, agency_id) ON DELETE CASCADE;

-- Keep reports_client_id_fkey for existing PostgREST column-hinted embeds.
ALTER TABLE public.report_tasks
    DROP CONSTRAINT report_tasks_report_id_fkey,
    ADD CONSTRAINT report_tasks_report_client_fkey
        FOREIGN KEY (report_id, client_id)
        REFERENCES public.reports (id, client_id) ON DELETE CASCADE;

ALTER TABLE public.portal_tokens
    DROP CONSTRAINT portal_tokens_client_id_fkey,
    ADD CONSTRAINT portal_tokens_client_agency_fkey
        FOREIGN KEY (client_id, agency_id)
        REFERENCES public.clients (id, agency_id) ON DELETE CASCADE;

ALTER TABLE public.sprint_metrics
    DROP CONSTRAINT sprint_metrics_client_id_fkey,
    ADD CONSTRAINT sprint_metrics_client_agency_fkey
        FOREIGN KEY (client_id, agency_id)
        REFERENCES public.clients (id, agency_id) ON DELETE CASCADE;

-- The two relationships also enforce report/agency consistency transitively.
-- Preserve the delivery record when only its report is deleted.
ALTER TABLE public.delivery_logs
    DROP CONSTRAINT delivery_logs_client_id_fkey,
    DROP CONSTRAINT delivery_logs_report_id_fkey,
    ADD CONSTRAINT delivery_logs_client_agency_fkey
        FOREIGN KEY (client_id, agency_id)
        REFERENCES public.clients (id, agency_id) ON DELETE CASCADE,
    ADD CONSTRAINT delivery_logs_report_client_fkey
        FOREIGN KEY (report_id, client_id)
        REFERENCES public.reports (id, client_id) ON DELETE SET NULL (report_id);

-- The public portal uses its scoped RPCs. Supabase default grants can include
-- table privileges beyond the DML operations checked by RLS.
REVOKE ALL PRIVILEGES ON TABLE
    public.clients, public.reports, public.report_tasks, public.portal_tokens,
    public.delivery_logs, public.sprint_metrics, public.audit_logs
    FROM PUBLIC, anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE
    public.clients, public.reports, public.report_tasks, public.portal_tokens,
    public.delivery_logs, public.sprint_metrics, public.audit_logs
    FROM authenticated;

COMMIT;
