/**
 * ==============================================================================
 * ClientPulse AI — Supabase Database Types
 * File: src/types/database.types.ts
 *
 * Generated TypeScript contract reflecting the complete Supabase PostgreSQL schema.
 * Issue: [BE-01] [P0] [L] Criar schema PostgreSQL no Supabase #15
 * ==============================================================================
 */

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      report_templates: {
        Row: {
          agency_id: string;
          created_at: string;
          created_by: string;
          id: string;
        };
        ComputedFields: never;
        Insert: {
          agency_id: string;
          created_at?: string;
          created_by: string;
          id?: string;
        };
        Update: {
          agency_id?: string;
          created_at?: string;
          created_by?: string;
          id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "report_templates_agency_id_fkey";
            columns: [
              "agency_id"
            ];
            isOneToOne: false;
            referencedRelation: "agencies";
            referencedColumns: [
              "id"
            ];
          },
          {
            foreignKeyName: "report_templates_agency_id_fkey";
            columns: [
              "agency_id"
            ];
            isOneToOne: false;
            referencedRelation: "success_metrics";
            referencedColumns: [
              "agency_id"
            ];
          }
        ];
      };
      report_template_versions: {
        Row: {
          agency_id: string;
          created_at: string;
          created_by: string;
          detail: string;
          id: string;
          language: string;
          revision: number;
          sections: (string)[];
          template_id: string;
          tone: string;
        };
        ComputedFields: never;
        Insert: {
          agency_id: string;
          created_at?: string;
          created_by: string;
          detail: string;
          id?: string;
          language: string;
          revision: number;
          sections: (string)[];
          template_id: string;
          tone: string;
        };
        Update: {
          agency_id?: string;
          created_at?: string;
          created_by?: string;
          detail?: string;
          id?: string;
          language?: string;
          revision?: number;
          sections?: (string)[];
          template_id?: string;
          tone?: string;
        };
        Relationships: [
          {
            foreignKeyName: "report_template_versions_agency_id_template_id_fkey";
            columns: [
              "agency_id",
              "template_id"
            ];
            isOneToOne: false;
            referencedRelation: "report_templates";
            referencedColumns: [
              "agency_id",
              "id"
            ];
          }
        ];
      };
      report_config_versions: {
        Row: {
          agency_id: string;
          client_id: string;
          created_at: string;
          created_by: string;
          detail: string;
          id: string;
          language: string;
          project_id: string | null;
          revision: number;
          selector_field_id: string | null;
          selector_option_id: string | null;
          template_version_id: string;
          tone: string;
          weekly_day: number;
          weekly_hour_utc: number;
        };
        ComputedFields: never;
        Insert: {
          agency_id: string;
          client_id: string;
          created_at?: string;
          created_by: string;
          detail: string;
          id?: string;
          language: string;
          project_id?: string | null;
          revision: number;
          selector_field_id?: string | null;
          selector_option_id?: string | null;
          template_version_id: string;
          tone: string;
          weekly_day: number;
          weekly_hour_utc: number;
        };
        Update: {
          agency_id?: string;
          client_id?: string;
          created_at?: string;
          created_by?: string;
          detail?: string;
          id?: string;
          language?: string;
          project_id?: string | null;
          revision?: number;
          selector_field_id?: string | null;
          selector_option_id?: string | null;
          template_version_id?: string;
          tone?: string;
          weekly_day?: number;
          weekly_hour_utc?: number;
        };
        Relationships: [
          {
            foreignKeyName: "report_config_versions_agency_id_template_version_id_fkey";
            columns: [
              "agency_id",
              "template_version_id"
            ];
            isOneToOne: false;
            referencedRelation: "report_template_versions";
            referencedColumns: [
              "agency_id",
              "id"
            ];
          },
          {
            foreignKeyName: "report_config_versions_client_id_agency_id_fkey";
            columns: [
              "client_id",
              "agency_id"
            ];
            isOneToOne: false;
            referencedRelation: "clients";
            referencedColumns: [
              "id",
              "agency_id"
            ];
          }
        ];
      };
      report_config_current: {
        Row: {
          agency_id: string;
          client_id: string;
          version_id: string;
        };
        ComputedFields: never;
        Insert: {
          agency_id: string;
          client_id: string;
          version_id: string;
        };
        Update: {
          agency_id?: string;
          client_id?: string;
          version_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "report_config_current_agency_id_client_id_version_id_fkey";
            columns: [
              "agency_id",
              "client_id",
              "version_id"
            ];
            isOneToOne: true;
            referencedRelation: "report_config_versions";
            referencedColumns: [
              "agency_id",
              "client_id",
              "id"
            ];
          }
        ];
      };
      profiles: {
        Row: {
          id: string;
          agency_id: string | null;
          full_name: string | null;
          email: string | null;
          avatar_url: string | null;
          role: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          agency_id?: string | null;
          full_name?: string | null;
          email?: string | null;
          avatar_url?: string | null;
          role?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          agency_id?: string | null;
          full_name?: string | null;
          email?: string | null;
          avatar_url?: string | null;
          role?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profiles_agency_id_fkey";
            columns: ["agency_id"];
            referencedRelation: "agencies";
            referencedColumns: ["id"];
          },
        ];
      };

      agencies: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };

      github_integrations: {
        Row: {
          id: string;
          agency_id: string;
          pat_token: string | null;
          pat_token_encrypted: string | null;
          github_username: string | null;
          is_valid: boolean;
          last_synced_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          agency_id: string;
          pat_token?: string | null;
          pat_token_encrypted?: string | null;
          github_username?: string | null;
          is_valid?: boolean;
          last_synced_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          agency_id?: string;
          pat_token?: string | null;
          pat_token_encrypted?: string | null;
          github_username?: string | null;
          is_valid?: boolean;
          last_synced_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "github_integrations_agency_id_fkey";
            columns: ["agency_id"];
            referencedRelation: "agencies";
            referencedColumns: ["id"];
          },
        ];
      };

      clients: {
        Row: {
          id: string;
          agency_id: string;
          name: string;
          email: string;
          company_name: string | null;
          communication_tone: string;
          language: "pt" | "en";
          github_project_id: string;
          github_project_title: string | null;
          github_project_owner: string;
          github_project_type: "user" | "organization";
          column_mapping: Json;
          schedule_day_of_week: number;
          schedule_hour_utc: number;
          auto_send_enabled: boolean;
          portal_token: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          agency_id: string;
          name: string;
          email: string;
          company_name?: string | null;
          communication_tone?: string;
          language?: "pt" | "en";
          github_project_id: string;
          github_project_title: string | null;
          github_project_owner: string;
          github_project_type?: "user" | "organization";
          column_mapping?: Json;
          schedule_day_of_week?: number;
          schedule_hour_utc?: number;
          auto_send_enabled?: boolean;
          portal_token?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          agency_id?: string;
          name?: string;
          email?: string;
          company_name?: string | null;
          communication_tone?: string;
          language?: "pt" | "en";
          github_project_id?: string;
          github_project_title?: string | null;
          github_project_owner?: string;
          github_project_type?: "user" | "organization";
          column_mapping?: Json;
          schedule_day_of_week?: number;
          schedule_hour_utc?: number;
          auto_send_enabled?: boolean;
          portal_token?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "clients_agency_id_fkey";
            columns: ["agency_id"];
            referencedRelation: "agencies";
            referencedColumns: ["id"];
          },
        ];
      };

      reports: {
        Row: {
          id: string;
          client_id: string;
          agency_id: string;
          status: "draft" | "approved" | "sent" | "failed";
          period_start: string;
          period_end: string;
          summary_done: string;
          summary_blockers: string;
          summary_next_steps: string;
          raw_github_data: Json | null;
          approved_at: string | null;
          review_opened_at: string | null;
          sent_at: string | null;
          opened_at: string | null;
          email_delivery_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          agency_id: string;
          status?: "draft" | "approved" | "sent" | "failed";
          period_start: string;
          period_end: string;
          summary_done: string;
          summary_blockers: string;
          summary_next_steps: string;
          raw_github_data?: Json | null;
          approved_at?: string | null;
          review_opened_at?: string | null;
          sent_at?: string | null;
          opened_at?: string | null;
          email_delivery_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          agency_id?: string;
          status?: "draft" | "approved" | "sent" | "failed";
          period_start?: string;
          period_end?: string;
          summary_done?: string;
          summary_blockers?: string;
          summary_next_steps?: string;
          raw_github_data?: Json | null;
          approved_at?: string | null;
          review_opened_at?: string | null;
          sent_at?: string | null;
          opened_at?: string | null;
          email_delivery_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reports_client_id_fkey";
            columns: ["client_id"];
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reports_agency_id_fkey";
            columns: ["agency_id"];
            referencedRelation: "agencies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reports_client_agency_fkey";
            columns: ["client_id", "agency_id"];
            referencedRelation: "clients";
            referencedColumns: ["id", "agency_id"];
          },
        ];
      };

      sprint_metrics: {
        Row: {
          id: string;
          client_id: string;
          agency_id: string;
          sprint: string;
          label: string;
          completed: number;
          planned: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          agency_id: string;
          sprint: string;
          label: string;
          completed?: number;
          planned?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          agency_id?: string;
          sprint?: string;
          label?: string;
          completed?: number;
          planned?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "sprint_metrics_agency_id_fkey";
            columns: ["agency_id"];
            referencedRelation: "agencies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "sprint_metrics_client_agency_fkey";
            columns: ["client_id", "agency_id"];
            referencedRelation: "clients";
            referencedColumns: ["id", "agency_id"];
          },
        ];
      };

      portal_tokens: {
        Row: {
          id: string;
          client_id: string;
          agency_id: string;
          token: string;
          is_active: boolean;
          expires_at: string | null;
          revoked_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          client_id: string;
          agency_id: string;
          token?: string;
          is_active?: boolean;
          expires_at?: string | null;
          revoked_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          client_id?: string;
          agency_id?: string;
          token?: string;
          is_active?: boolean;
          expires_at?: string | null;
          revoked_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "portal_tokens_agency_id_fkey";
            columns: ["agency_id"];
            referencedRelation: "agencies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "portal_tokens_client_agency_fkey";
            columns: ["client_id", "agency_id"];
            referencedRelation: "clients";
            referencedColumns: ["id", "agency_id"];
          },
        ];
      };

      delivery_logs: {
        Row: {
          id: string;
          report_id: string | null;
          client_id: string;
          agency_id: string;
          status: "sent" | "delivered" | "bounced" | "failed";
          email_service: string;
          recipient_email: string;
          message_id: string | null;
          error_message: string | null;
          sent_at: string;
        };
        Insert: {
          id?: string;
          report_id?: string | null;
          client_id: string;
          agency_id: string;
          status?: "sent" | "delivered" | "bounced" | "failed";
          email_service?: string;
          recipient_email: string;
          message_id?: string | null;
          error_message?: string | null;
          sent_at?: string;
        };
        Update: {
          id?: string;
          report_id?: string | null;
          client_id?: string;
          agency_id?: string;
          status?: "sent" | "delivered" | "bounced" | "failed";
          email_service?: string;
          recipient_email?: string;
          message_id?: string | null;
          error_message?: string | null;
          sent_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "delivery_logs_agency_id_fkey";
            columns: ["agency_id"];
            referencedRelation: "agencies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "delivery_logs_client_agency_fkey";
            columns: ["client_id", "agency_id"];
            referencedRelation: "clients";
            referencedColumns: ["id", "agency_id"];
          },
          {
            foreignKeyName: "delivery_logs_report_client_fkey";
            columns: ["report_id", "client_id"];
            referencedRelation: "reports";
            referencedColumns: ["id", "client_id"];
          },
        ];
      };

      report_tasks: {
        Row: {
          id: string;
          report_id: string;
          client_id: string;
          github_item_id: string;
          title: string;
          status_category: "done" | "in_progress" | "blocked";
          assignee: string | null;
          labels: string[];
          closed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          report_id: string;
          client_id: string;
          github_item_id: string;
          title: string;
          status_category: "done" | "in_progress" | "blocked";
          assignee?: string | null;
          labels?: string[];
          closed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          report_id?: string;
          client_id?: string;
          github_item_id?: string;
          title?: string;
          status_category?: "done" | "in_progress" | "blocked";
          assignee?: string | null;
          labels?: string[];
          closed_at?: string | null;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "report_tasks_client_id_fkey";
            columns: ["client_id"];
            referencedRelation: "clients";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "report_tasks_report_client_fkey";
            columns: ["report_id", "client_id"];
            referencedRelation: "reports";
            referencedColumns: ["id", "client_id"];
          },
        ];
      };
      audit_logs: {
        Row: {
          id: string;
          agency_id: string;
          actor_user_id: string | null;
          action: string;
          entity_type: string;
          entity_id: string;
          details: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          agency_id: string;
          actor_user_id?: string | null;
          action: string;
          entity_type: string;
          entity_id: string;
          details?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          agency_id?: string;
          actor_user_id?: string | null;
          action?: string;
          entity_type?: string;
          entity_id?: string;
          details?: Json;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "audit_logs_agency_id_fkey";
            columns: ["agency_id"];
            referencedRelation: "agencies";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      approve_report_revision: {
        Args: {
          p_actor_id: string;
          p_client_id: string;
          p_confirmation: Json;
          p_expected_revision_id: string;
          p_recipient_binding: string;
          p_render_digest: string;
          p_session_id: string;
          p_window_end: string;
          p_window_start: string;
        };
        Returns: Json;
      };
      read_report_approval: {
        Args: {
          p_actor_id: string;
          p_client_id: string;
          p_revision_id: string | null;
          p_window_end: string;
          p_window_start: string;
        };
        Returns: Json;
      };
      correct_report_revision: {
        Args: {
          p_actor_id: string;
          p_candidate: string;
          p_client_id: string;
          p_expected_revision_id: string;
          p_window_end: string;
          p_window_start: string;
        };
        Returns: Json;
      };
      read_report_revision: {
        Args: {
          p_actor_id: string;
          p_client_id: string;
          p_revision_id: string | null;
          p_window_end: string;
          p_window_start: string;
        };
        Returns: Json;
      };
      read_report_review_target: {
        Args: {
          p_agency_id: string;
          p_client_id: string;
          p_expected_context: Json;
          p_window_end: string;
          p_window_start: string;
        };
        Returns: Json;
      };
      persist_report_revision: {
        Args: {
          p_candidate: Json;
          p_client_id: string;
          p_evidence: Json;
          p_expected_context: Json;
          p_expected_revision_id: string | null;
          p_mode: string;
          p_provenance: Json;
          p_window_end: string;
          p_window_start: string;
        };
        Returns: string;
      };
      save_report_template: {
        Args: {
          p_detail: string;
          p_language: string;
          p_sections: (string)[];
          p_template_id: string | null;
          p_tone: string;
        };
        Returns: string;
      };
      resolve_report_generation_context: {
        Args: { p_agency_id: string; p_client_id: string };
        Returns: Json;
      };
      save_report_configuration: {
        Args: {
          p_client_id: string;
          p_detail: string;
          p_expected_version_id: string | null;
          p_language: string;
          p_project_id?: string;
          p_selector_field_id?: string;
          p_selector_option_id?: string;
          p_template_version_id: string;
          p_tone: string;
          p_weekly_day: number;
          p_weekly_hour_utc: number;
        };
        Returns: string;
      };
      get_my_agency_id: {
        Args: Record<PropertyKey, never>;
        Returns: string | null;
      };
      get_portal_data_by_token: {
        Args: {
          p_token: string;
        };
        Returns: Json | null;
      };
      sync_client_sprint_metrics: {
        Args: {
          p_client_id: string;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
  };
}

/** Convenience helper types */
export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"];
export type InsertTables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Insert"];
export type UpdateTables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Update"];
