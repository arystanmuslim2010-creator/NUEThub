
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {

  "nuet_api": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "abandon_mock":
{ Args: { "attempt_id": string,"expected_revision": number,"request_id": string }; Returns: Json
                           },
"abandon_practice":
{ Args: { "expected_revision": number,"request_id": string,"session_id": string }; Returns: Json
                           },
"accept_policy":
{ Args: { "policy_kind": string,"request_id": string,"version": string }; Returns: Json
                           },
"account_bootstrap":
{ Args: { "request_id": string }; Returns: Json
                           },
"admin_apply_correction":
{ Args: { "manifest_hash": string,"request_id": string,"review_id": string }; Returns: Json
                           },
"admin_apply_word_review":
{ Args: { "manifest_hash": string,"request_id": string,"review_id": string }; Returns: Json
                           },
"admin_archive":
{ Args: { "expected_revision": number,"manifest_hash": string,"request_id": string,"review_id": string }; Returns: Json
                           },
"admin_archive_mock":
{ Args: { "expected_revision": number,"manifest_hash": string,"request_id": string,"review_id": string }; Returns: Json
                           },
"admin_content_overview":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"admin_asset_location":
{ Args: { "asset_id": string,"revision_id": string }; Returns: Json
                           },
"admin_assign_role":
{ Args: { "enabled": boolean,"expected_revision": number,"reason": string,"request_id": string,"role_name": string,"target": string }; Returns: Json
                           },
"admin_commit_import":
{ Args: { "batch_id": string,"manifest_hash": string,"request_id": string }; Returns: Json
                           },
"admin_commit_mock_import":
{ Args: { "batch_id": string,"manifest_hash": string,"request_id": string }; Returns: Json
                           },
"admin_commit_vocab_import":
{ Args: { "batch_id": string,"manifest_hash": string,"request_id": string }; Returns: Json
                           },
"admin_copy_question":
{ Args: { "mock_paper_id"?: string,"mock_section_code"?: string,"owner_kind": string,"request_id": string,"source_revision_id": string,"stage_id"?: string,"subject_id": string,"topic_id": string }; Returns: Json
                           },
"admin_correction_preview":
{ Args: { "corrected_key": string,"reason": string,"revision_id": string }; Returns: Json
                           },
"admin_create_question":
{ Args: { "draft": Json,"mock_paper_id"?: string,"mock_section_code"?: string,"owner_kind": string,"request_id": string,"stage_id"?: string }; Returns: Json
                           },
"admin_get_draft":
{ Args: { "question_id": string,"revision_id"?: string }; Returns: Json
                           },
"admin_get_word_draft":
{ Args: { "word_id": string }; Returns: Json
                           },
"admin_get_student": { Args: { target_account_id: string; purpose: string }; Returns: Json };
"admin_access_policy": { Args: Record<string, never>; Returns: Json };
"admin_editorial_audit_page": { Args: { category?: string; before_id?: string }; Returns: Json };
"admin_discard_restored_bank_draft": { Args: { question_id: string; expected_revision: number; reason: string; request_id: string }; Returns: Json };
"admin_publish_free_policy": { Args: { expected_version: number; allowances: Json; reason: string; request_id: string }; Returns: Json };
"admin_student_summary": { Args: Record<string, never>; Returns: Json };
"admin_content_activity": { Args: Record<string, never>; Returns: Json };
"admin_catalog_archive": { Args: { collection: string; search?: string; after_id?: string }; Returns: Json };
"admin_change_archive_draft": { Args: { collection: string; item_id: string; expected_revision: number; operation: string; reason: string; request_id: string }; Returns: Json };
"dodo_my_billing": { Args: Record<string, never>; Returns: Json };
"dodo_admin_billing": { Args: { target: string; purpose: string }; Returns: Json };
"dodo_webhook_failures": { Args: Record<string, never>; Returns: Json };
"dodo_billing_audit": { Args: Record<string, never>; Returns: Json };
"admin_students": { Args: { purpose: string; search?: string; plan_filter?: string; after_id?: string }; Returns: Json };
"admin_grant_access":
{ Args: { "reason": string,"request_id": string,"target": string,"valid_until": string }; Returns: Json
                           },
"admin_import_stage":
{ Args: { "mock_paper_id"?: string,"mock_section_code"?: string,"owner_kind": string,"request_id": string,"rows_json": Json,"stage_id"?: string }; Returns: Json
                           },
"admin_media_access":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"admin_mock_list":
{ Args: { "after_id"?: string,"page_size"?: number }; Returns: Json
                           },
"admin_mock_preview":
{ Args: { "paper_id": string,"version_id"?: string }; Returns: Json
                           },
"admin_publish":
{ Args: { "expected_revision": number,"manifest_hash": string,"request_id": string,"review_id": string }; Returns: Json
                           },
"admin_publish_mock":
{ Args: { "expected_revision": number,"manifest_hash": string,"request_id": string,"review_id": string }; Returns: Json
                           },
"admin_publish_path":
{ Args: { "expected_revision": number,"manifest_hash": string,"request_id": string,"review_id": string }; Returns: Json
                           },
"admin_question_list":
{ Args: { "after_id"?: string,"archive_only"?: boolean,"page_size"?: number,"parent_id"?: string,"scope": string }; Returns: Json
                           },
"admin_bank_catalog":
{ Args: { archived?: boolean; after_id?: string; search_text?: string; status_filter?: string; subject_filter?: string; topic_filter?: string; level_filter?: string; access_filter?: string }; Returns: Json },
"admin_media_catalog":
{ Args: { collection: "mock" | "word"; after_id?: string; search_text?: string; status_filter?: string; access_filter?: string; topic_filter?: string }; Returns: Json },
"admin_report_resolve":
{ Args: { "expected_revision": number,"new_status": string,"reason": string,"report_id": string,"request_id": string }; Returns: Json
                           },
"admin_reports":
{ Args: { "before_id"?: string,"before_time"?: string,"page_size"?: number,"status_filter"?: string }; Returns: Json
                           },
"admin_restore":
{ Args: { "expected_revision": number,"manifest_hash": string,"request_id": string,"review_id": string }; Returns: Json
                           },
"admin_review_mock":
{ Args: { "expected_revision": number,"operation"?: string,"paper_id": string,"reason": string }; Returns: Json
                           },
"admin_review_path":
{ Args: { "expected_revision": number,"ordered_stage_ids": (string)[],"path_id": string,"reason": string }; Returns: Json
                           },
"admin_review_publish":
{ Args: { "entity_id": string,"entity_kind": string,"expected_revision": number,"operation"?: string,"reason": string,"semantic_change"?: boolean,"source_revision_id"?: string }; Returns: Json
                           },
"admin_review_word":
{ Args: { "expected_revision": number,"operation": string,"reason": string,"word_id": string }; Returns: Json
                           },
"admin_revoke_grant":
{ Args: { "grant_id": string,"reason": string,"request_id": string }; Returns: Json
                           },
"admin_save_mock":
{ Args: { "access_tier": string,"description": string,"difficulty": string,"expected_revision": number,"format_id": string,"kind": string,"paper_id"?: string,"preview_enabled": boolean,"request_id": string,"sections": Json,"title": string }; Returns: Json
                           },
"admin_save_path":
{ Args: { "expected_revision": number,"path_id"?: string,"request_id": string,"subject_id": string,"title": string }; Returns: Json
                           },
"admin_save_question_draft":
{ Args: { "draft": Json,"expected_revision": number,"question_id": string,"request_id": string }; Returns: Json
                           },
"admin_save_stage":
{ Args: { "access_tier": string,"description": string,"expected_revision": number,"path_id": string,"question_ids": (string)[],"request_id": string,"stage_id"?: string,"threshold_bp": number,"title": string }; Returns: Json
                           },
"admin_save_taxonomy":
{ Args: { "changes": Json,"expected_revision": number,"kind": string,"request_id": string,"target_id"?: string }; Returns: Json
                           },
"admin_save_word":
{ Args: { "draft": Json,"expected_revision": number,"request_id": string,"word_id"?: string }; Returns: Json
                           },
"admin_set_account_state":
{ Args: { "expected_revision": number,"reason": string,"request_id": string,"state": string,"target": string }; Returns: Json
                           },
"admin_stage_list":
{ Args: { "path_id"?: string }; Returns: Json
                           },
"admin_stage_mock_import":
{ Args: { "definition": Json,"expected_revision": number,"paper_id": string,"request_id": string }; Returns: Json
                           },
"admin_stage_vocab_import":
{ Args: { "request_id": string,"rows_json": Json }; Returns: Json
                           },
"admin_taxonomy_list":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"admin_withdraw_question":
{ Args: { "expected_revision": number,"manifest_hash": string,"request_id": string,"review_id": string }; Returns: Json
                           },
"admin_word_list":
{ Args: { "after_id"?: string,"page_size"?: number }; Returns: Json
                           },
"advance_vocab":
{ Args: { "expected_revision": number,"position": number,"request_id": string,"session_id": string }; Returns: Json
                           },
"bank_facets":
{ Args: { "bank_number"?: number,"bookmarked"?: boolean,"difficulty"?: string,"search"?: string,"status"?: string,"subject_id"?: string,"topic_ids"?: (string)[] }; Returns: Json
                           },
"bank_page":
{ Args: { "after_bank_number"?: number,"after_id"?: string,"bank_number"?: number,"bookmarked"?: boolean,"difficulty"?: string,"page_size"?: number,"search"?: string,"status"?: string,"subject_id"?: string,"topic_ids"?: (string)[] }; Returns: Json
                           },
"bank_taxonomy":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"billing_status":
{ Args: { "checkout_id"?: string }; Returns: Json
                           },
"billing_test_checkout":
{ Args: { "actor": string,"expected_offer_version": number,"offer": string,"request_id": string }; Returns: Json
                           },
"billing_test_event":
{ Args: { "amount_minor": number,"currency": string,"customer_ref": string,"event_hash": string,"event_id": string,"event_type": string,"occurred_at": string,"offer_id": string,"paid_from": string,"paid_through": string,"revision": number,"session_ref": string }; Returns: Json
                           },
"check_context":
{ Args: { "context_item_id": string,"item_id": string,"option_id": string,"request_id": string,"session_id": string }; Returns: Json
                           },
"check_practice_answer":
{ Args: { "expected_item_revision": number,"item_id": string,"question_revision_id": string,"request_id": string,"selected_option_id": string,"session_id": string }; Returns: Json
                           },
"exam_asset_location":
{ Args: { "asset_id": string,"attempt_id": string,"item_id": string,"purpose": string }; Returns: Json
                           },
"finalize_mock":
{ Args: { "attempt_id": string,"confirm_unanswered": boolean,"request_id": string }; Returns: Json
                           },
"finish_practice":
{ Args: { "accept_unanswered": boolean,"expected_revision": number,"request_id": string,"session_id": string }; Returns: Json
                           },
"finish_vocab":
{ Args: { "request_id": string,"session_id": string }; Returns: Json
                           },
"get_access":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_analytics":
{ Args: { "kind"?: string,"period"?: number,"subject_ids"?: (string)[],"topic_ids"?: (string)[] }; Returns: Json
                           },
"get_dashboard":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_job_status":
{ Args: { "job_id": string }; Returns: Json
                           },
"get_me":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_mock_result":
{ Args: { "attempt_id": string }; Returns: Json
                           },
"get_mock_review":
{ Args: { "after_index"?: number,"attempt_id": string,"filter"?: string,"page_size"?: number }; Returns: Json
                           },
"get_path":
{ Args: { "subject_id": string }; Returns: Json
                           },
"list_mocks":
{ Args: { "after_id"?: string,"kind_filter"?: string,"page_size"?: number }; Returns: Json
                           },
"mock_history":
{ Args: { "before_id"?: string,"before_time"?: string,"kind"?: string,"page_size"?: number }; Returns: Json
                           },
"practice_asset_location":
{ Args: { "asset_id": string,"item_id": string,"purpose": string,"session_id": string }; Returns: Json
                           },
"practice_history":
{ Args: { "before_id"?: string,"before_time"?: string,"mode"?: string,"page_size"?: number }; Returns: Json
                           },
"public_offers":
{ Args: { "locale"?: string }; Returns: Json
                           },
"publish_content":
{ Args: { "entity_id": string,"expected_revision": number,"kind": string,"reason"?: string,"request_id": string,"semantic_change"?: boolean,"stage_ids"?: (string)[] }; Returns: Json
                           },
"question_asset_store":
{ Args: { "actor": string,"byte_count": number,"digest_hex": string,"height": number,"request_id": string,"stored": boolean,"width": number }; Returns: Json
                           },
"rate_recall":
{ Args: { "item_id": string,"known": boolean,"request_id": string,"session_id": string }; Returns: Json
                           },
"report_question":
{ Args: { "detail": string,"item_id": string,"reason_code": string,"request_id": string,"revision_id": string }; Returns: Json
                           },
"request_delete":
{ Args: { "confirmed": boolean,"request_id": string }; Returns: Json
                           },
"request_export":
{ Args: { "request_id": string }; Returns: Json
                           },
"resume_mock":
{ Args: { "attempt_id"?: string }; Returns: Json
                           },
"resume_practice":
{ Args: { "session_id"?: string }; Returns: Json
                           },
"resume_vocab":
{ Args: { "session_id"?: string }; Returns: Json
                           },
"reveal_word":
{ Args: { "item_id": string,"request_id": string,"session_id": string }; Returns: Json
                           },
"save_exam_answer":
{ Args: { "attempt_id": string,"expected_item_revision": number,"item_id": string,"option_id": string,"request_id": string,"section_id": string }; Returns: Json
                           },
"save_practice_draft":
{ Args: { "expected_revision": number,"item_id": string,"request_id": string,"selected_option_id": string,"session_id": string }; Returns: Json
                           },
"set_adaptive":
{ Args: { "enabled": boolean,"expected_revision": number,"request_id": string }; Returns: Json
                           },
"set_bookmark":
{ Args: { "desired": boolean,"question_id": string,"request_id": string }; Returns: Json
                           },
"set_exam_flag":
{ Args: { "attempt_id": string,"expected_item_revision": number,"flagged": boolean,"item_id": string,"request_id": string,"section_id": string }; Returns: Json
                           },
"set_exam_position":
{ Args: { "attempt_id": string,"expected_section_revision": number,"position": number,"request_id": string,"section_id": string }; Returns: Json
                           },
"set_practice_position":
{ Args: { "expected_revision": number,"position": number,"request_id": string,"session_id": string }; Returns: Json
                           },
"start_custom_mock":
{ Args: { "count": number,"difficulty"?: string,"duration_seconds": number,"request_id": string,"subject_id"?: string,"topic_ids"?: (string)[] }; Returns: Json
                           },
"start_mock":
{ Args: { "paper_id": string,"request_id": string }; Returns: Json
                           },
"start_next_section":
{ Args: { "attempt_id": string,"expected_revision": number,"request_id": string }; Returns: Json
                           },
"start_practice":
{ Args: { "accept_smaller_count"?: number,"bank_status"?: string,"bookmarked_only"?: boolean,"desired_count"?: number,"difficulty"?: string,"exact_bank_number"?: number,"mode": string,"ordered_question_ids"?: (string)[],"replace_open_session_id"?: string,"request_id": string,"search_text"?: string,"stage_id"?: string,"subject_id"?: string,"topic_ids"?: (string)[] }; Returns: Json
                           },
"start_vocab":
{ Args: { "minutes": number,"mode": string,"request_id": string }; Returns: Json
                           },
"start_vocab_practice":
{ Args: { "minutes": number,"practice_states": string[],"request_id": string }; Returns: Json
                           },
"submit_exam_section":
{ Args: { "attempt_id": string,"expected_section_revision": number,"request_id": string,"section_id": string }; Returns: Json
                           },
"test_billing_offer":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"update_profile":
{ Args: { "expected_revision": number,"patch": Json,"request_id": string }; Returns: Json
                           },
"vocab_page":
{ Args: { "after_id"?: string,"after_term"?: string,"due_only"?: boolean,"page_size"?: number,"search"?: string }; Returns: Json
                           },
"vocab_summary":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"vocab_practice_counts":
{ Args: Record<PropertyKey, never>; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "nuet_api">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "nuet_api": {
          Enums: {

          }
        }
} as const
