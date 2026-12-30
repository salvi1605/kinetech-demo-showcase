export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "13.0.5"
  }
  public: {
    Tables: {
      appointment_status_history: {
        Row: {
          appointment_id: string
          changed_at: string | null
          changed_by: string | null
          id: string
          new_status: Database["public"]["Enums"]["appointment_status"] | null
          old_status: Database["public"]["Enums"]["appointment_status"] | null
        }
        ComputedFields: never
        Insert: {
          appointment_id: string
          changed_at?: string | null
          changed_by?: string | null
          id?: string
          new_status?: Database["public"]["Enums"]["appointment_status"] | null
          old_status?: Database["public"]["Enums"]["appointment_status"] | null
        }
        Update: {
          appointment_id?: string
          changed_at?: string | null
          changed_by?: string | null
          id?: string
          new_status?: Database["public"]["Enums"]["appointment_status"] | null
          old_status?: Database["public"]["Enums"]["appointment_status"] | null
        }
        Relationships: [
          {
            foreignKeyName: "appointment_status_history_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_status_history_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      appointments: {
        Row: {
          clinic_id: string
          created_at: string | null
          created_by: string | null
          date: string
          duration_minutes: number
          id: string
          is_charged: boolean
          mode: Database["public"]["Enums"]["appointment_mode"]
          notes: string | null
          patient_id: string | null
          practitioner_id: string
          start_time: string
          status: Database["public"]["Enums"]["appointment_status"]
          sub_slot: number
          treatment_type_id: string | null
          updated_at: string | null
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          created_at?: string | null
          created_by?: string | null
          date: string
          duration_minutes: number
          id?: string
          is_charged?: boolean
          mode?: Database["public"]["Enums"]["appointment_mode"]
          notes?: string | null
          patient_id?: string | null
          practitioner_id: string
          start_time: string
          status?: Database["public"]["Enums"]["appointment_status"]
          sub_slot?: number
          treatment_type_id?: string | null
          updated_at?: string | null
          updated_by?: string | null
        }
        Update: {
          clinic_id?: string
          created_at?: string | null
          created_by?: string | null
          date?: string
          duration_minutes?: number
          id?: string
          is_charged?: boolean
          mode?: Database["public"]["Enums"]["appointment_mode"]
          notes?: string | null
          patient_id?: string | null
          practitioner_id?: string
          start_time?: string
          status?: Database["public"]["Enums"]["appointment_status"]
          sub_slot?: number
          treatment_type_id?: string | null
          updated_at?: string | null
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "appointments_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_treatment_type_id_fkey"
            columns: ["treatment_type_id"]
            isOneToOne: false
            referencedRelation: "treatment_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          clinic_id: string | null
          created_at: string | null
          entity_id: string | null
          entity_type: string
          id: string
          payload: Json | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          clinic_id?: string | null
          created_at?: string | null
          entity_id?: string | null
          entity_type: string
          id?: string
          payload?: Json | null
          user_id?: string | null
        }
        Update: {
          action?: string
          clinic_id?: string | null
          created_at?: string | null
          entity_id?: string | null
          entity_type?: string
          id?: string
          payload?: Json | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_log_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      auto_reminder_log: {
        Row: {
          appointment_id: string | null
          clinic_id: string
          created_at: string
          id: string
          patient_id: string | null
          reason: string | null
          reminder_type: string
          result: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          clinic_id: string
          created_at?: string
          id?: string
          patient_id?: string | null
          reason?: string | null
          reminder_type?: string
          result: string
          updated_at?: string
        }
        Update: {
          appointment_id?: string | null
          clinic_id?: string
          created_at?: string
          id?: string
          patient_id?: string | null
          reason?: string | null
          reminder_type?: string
          result?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "auto_reminder_log_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "auto_reminder_log_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "auto_reminder_log_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      availability_version_slots: {
        Row: {
          capacity: number | null
          from_time: string
          id: string
          slot_minutes: number | null
          to_time: string
          version_id: string
          weekday: number
        }
        ComputedFields: never
        Insert: {
          capacity?: number | null
          from_time: string
          id?: string
          slot_minutes?: number | null
          to_time: string
          version_id: string
          weekday: number
        }
        Update: {
          capacity?: number | null
          from_time?: string
          id?: string
          slot_minutes?: number | null
          to_time?: string
          version_id?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "availability_version_slots_version_id_fkey"
            columns: ["version_id"]
            isOneToOne: false
            referencedRelation: "availability_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      availability_versions: {
        Row: {
          clinic_id: string
          created_at: string
          created_by: string | null
          id: string
          practitioner_id: string
          updated_at: string
          valid_from: string | null
          valid_until: string | null
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          practitioner_id: string
          updated_at?: string
          valid_from?: string | null
          valid_until?: string | null
        }
        Update: {
          clinic_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          practitioner_id?: string
          updated_at?: string
          valid_from?: string | null
          valid_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "availability_versions_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_versions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "availability_versions_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id"]
          },
        ]
      }
      clinic_settings: {
        Row: {
          allow_professional_self_block: boolean | null
          auto_email_reminders_enabled: boolean
          auto_mark_no_show: boolean
          auto_mark_no_show_time: string
          clinic_id: string
          created_at: string | null
          email_custom_message: string | null
          email_reminders_enabled: boolean
          email_subject_override: string | null
          id: string
          min_slot_minutes: number | null
          reminder_quiet_end: string
          reminder_quiet_start: string
          sub_slots_per_block: number
          updated_at: string | null
          workday_end: string | null
          workday_start: string | null
        }
        ComputedFields: never
        Insert: {
          allow_professional_self_block?: boolean | null
          auto_email_reminders_enabled?: boolean
          auto_mark_no_show?: boolean
          auto_mark_no_show_time?: string
          clinic_id: string
          created_at?: string | null
          email_custom_message?: string | null
          email_reminders_enabled?: boolean
          email_subject_override?: string | null
          id?: string
          min_slot_minutes?: number | null
          reminder_quiet_end?: string
          reminder_quiet_start?: string
          sub_slots_per_block?: number
          updated_at?: string | null
          workday_end?: string | null
          workday_start?: string | null
        }
        Update: {
          allow_professional_self_block?: boolean | null
          auto_email_reminders_enabled?: boolean
          auto_mark_no_show?: boolean
          auto_mark_no_show_time?: string
          clinic_id?: string
          created_at?: string | null
          email_custom_message?: string | null
          email_reminders_enabled?: boolean
          email_subject_override?: string | null
          id?: string
          min_slot_minutes?: number | null
          reminder_quiet_end?: string
          reminder_quiet_start?: string
          sub_slots_per_block?: number
          updated_at?: string | null
          workday_end?: string | null
          workday_start?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "clinic_settings_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: true
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      clinical_note_versions: {
        Row: {
          body: string
          change_reason: string | null
          clinical_data: Json | null
          edited_at: string
          edited_by: string | null
          id: string
          note_id: string
        }
        ComputedFields: never
        Insert: {
          body?: string
          change_reason?: string | null
          clinical_data?: Json | null
          edited_at?: string
          edited_by?: string | null
          id?: string
          note_id: string
        }
        Update: {
          body?: string
          change_reason?: string | null
          clinical_data?: Json | null
          edited_at?: string
          edited_by?: string | null
          id?: string
          note_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "clinical_note_versions_edited_by_fkey"
            columns: ["edited_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clinical_note_versions_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "patient_clinical_notes"
            referencedColumns: ["id"]
          },
        ]
      }
      clinics: {
        Row: {
          address: string | null
          appointment_instructions: string | null
          contact_email: string | null
          contact_phone: string | null
          country_code: string | null
          created_at: string | null
          default_currency: string | null
          default_locale: string | null
          id: string
          is_active: boolean | null
          name: string
          timezone: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          appointment_instructions?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          country_code?: string | null
          created_at?: string | null
          default_currency?: string | null
          default_locale?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          timezone?: string
          updated_at?: string | null
        }
        Update: {
          address?: string | null
          appointment_instructions?: string | null
          contact_email?: string | null
          contact_phone?: string | null
          country_code?: string | null
          created_at?: string | null
          default_currency?: string | null
          default_locale?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          timezone?: string
          updated_at?: string | null
        }
        Relationships: []
      }
      contact_messages: {
        Row: {
          clinic: string | null
          created_at: string
          email: string
          id: string
          is_read: boolean
          message: string
          name: string
        }
        ComputedFields: never
        Insert: {
          clinic?: string | null
          created_at?: string
          email: string
          id?: string
          is_read?: boolean
          message: string
          name: string
        }
        Update: {
          clinic?: string | null
          created_at?: string
          email?: string
          id?: string
          is_read?: boolean
          message?: string
          name?: string
        }
        Relationships: []
      }
      email_send_log: {
        Row: {
          created_at: string
          error_message: string | null
          id: string
          message_id: string | null
          metadata: Json | null
          recipient_email: string
          status: string
          template_name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_message?: string | null
          id?: string
          message_id?: string | null
          metadata?: Json | null
          recipient_email: string
          status: string
          template_name: string
        }
        Update: {
          created_at?: string
          error_message?: string | null
          id?: string
          message_id?: string | null
          metadata?: Json | null
          recipient_email?: string
          status?: string
          template_name?: string
        }
        Relationships: []
      }
      email_send_state: {
        Row: {
          auth_email_ttl_minutes: number
          batch_size: number
          id: number
          retry_after_until: string | null
          send_delay_ms: number
          transactional_email_ttl_minutes: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auth_email_ttl_minutes?: number
          batch_size?: number
          id?: number
          retry_after_until?: string | null
          send_delay_ms?: number
          transactional_email_ttl_minutes?: number
          updated_at?: string
        }
        Update: {
          auth_email_ttl_minutes?: number
          batch_size?: number
          id?: number
          retry_after_until?: string | null
          send_delay_ms?: number
          transactional_email_ttl_minutes?: number
          updated_at?: string
        }
        Relationships: []
      }
      email_unsubscribe_tokens: {
        Row: {
          created_at: string
          email: string
          id: string
          token: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          id?: string
          token: string
          used_at?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          token?: string
          used_at?: string | null
        }
        Relationships: []
      }
      holiday_calendar: {
        Row: {
          clinic_id: string | null
          country_code: string | null
          created_at: string | null
          date: string
          id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          clinic_id?: string | null
          country_code?: string | null
          created_at?: string | null
          date: string
          id?: string
          name: string
        }
        Update: {
          clinic_id?: string | null
          country_code?: string | null
          created_at?: string | null
          date?: string
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "holiday_calendar_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_clinical_notes: {
        Row: {
          appointment_id: string | null
          body: string
          clinic_id: string
          clinical_data: Json | null
          created_at: string | null
          created_by: string | null
          id: string
          is_completed: boolean | null
          note_date: string
          note_type: string
          patient_id: string
          practitioner_id: string | null
          start_time: string | null
          status: string | null
          title: string | null
          treatment_type: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          body: string
          clinic_id: string
          clinical_data?: Json | null
          created_at?: string | null
          created_by?: string | null
          id?: string
          is_completed?: boolean | null
          note_date: string
          note_type?: string
          patient_id: string
          practitioner_id?: string | null
          start_time?: string | null
          status?: string | null
          title?: string | null
          treatment_type?: string | null
          updated_at?: string | null
        }
        Update: {
          appointment_id?: string | null
          body?: string
          clinic_id?: string
          clinical_data?: Json | null
          created_at?: string | null
          created_by?: string | null
          id?: string
          is_completed?: boolean | null
          note_date?: string
          note_type?: string
          patient_id?: string
          practitioner_id?: string | null
          start_time?: string | null
          status?: string | null
          title?: string | null
          treatment_type?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_clinical_notes_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_clinical_notes_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_clinical_notes_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_clinical_notes_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_clinical_notes_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_custom_fields: {
        Row: {
          clinic_id: string
          created_at: string | null
          field_key: string
          field_type: string
          id: string
          is_active: boolean | null
          is_required: boolean | null
          name: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          created_at?: string | null
          field_key: string
          field_type: string
          id?: string
          is_active?: boolean | null
          is_required?: boolean | null
          name: string
          updated_at?: string | null
        }
        Update: {
          clinic_id?: string
          created_at?: string | null
          field_key?: string
          field_type?: string
          id?: string
          is_active?: boolean | null
          is_required?: boolean | null
          name?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_custom_fields_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_custom_values: {
        Row: {
          created_at: string | null
          field_id: string
          id: string
          patient_id: string
          updated_at: string | null
          value_bool: boolean | null
          value_date: string | null
          value_number: number | null
          value_text: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          field_id: string
          id?: string
          patient_id: string
          updated_at?: string | null
          value_bool?: boolean | null
          value_date?: string | null
          value_number?: number | null
          value_text?: string | null
        }
        Update: {
          created_at?: string | null
          field_id?: string
          id?: string
          patient_id?: string
          updated_at?: string | null
          value_bool?: boolean | null
          value_date?: string | null
          value_number?: number | null
          value_text?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_custom_values_field_id_fkey"
            columns: ["field_id"]
            isOneToOne: false
            referencedRelation: "patient_custom_fields"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_custom_values_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_documents: {
        Row: {
          clinic_id: string
          description: string | null
          file_type: string | null
          file_url: string
          id: string
          patient_id: string
          uploaded_at: string | null
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          description?: string | null
          file_type?: string | null
          file_url: string
          id?: string
          patient_id: string
          uploaded_at?: string | null
          uploaded_by?: string | null
        }
        Update: {
          clinic_id?: string
          description?: string | null
          file_type?: string | null
          file_url?: string
          id?: string
          patient_id?: string
          uploaded_at?: string | null
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_documents_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_documents_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_flag_definitions: {
        Row: {
          clinic_id: string
          code: string
          created_at: string | null
          description: string | null
          id: string
          is_active: boolean | null
          label: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          code: string
          created_at?: string | null
          description?: string | null
          id?: string
          is_active?: boolean | null
          label: string
          updated_at?: string | null
        }
        Update: {
          clinic_id?: string
          code?: string
          created_at?: string | null
          description?: string | null
          id?: string
          is_active?: boolean | null
          label?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patient_flag_definitions_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      patient_flags: {
        Row: {
          created_at: string | null
          details: string | null
          flag_definition_id: string
          id: string
          patient_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          details?: string | null
          flag_definition_id: string
          id?: string
          patient_id: string
        }
        Update: {
          created_at?: string | null
          details?: string | null
          flag_definition_id?: string
          id?: string
          patient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "patient_flags_flag_definition_id_fkey"
            columns: ["flag_definition_id"]
            isOneToOne: false
            referencedRelation: "patient_flag_definitions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "patient_flags_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
        ]
      }
      patients: {
        Row: {
          clinic_id: string
          contact_auth_email: boolean | null
          contact_auth_email_at: string | null
          contact_auth_whatsapp: boolean | null
          copago: number | null
          created_at: string | null
          date_of_birth: string
          deleted_at: string | null
          document_id: string
          email: string | null
          email_hard_bounce_count: number
          email_invalid: boolean
          emergency_contact_name: string | null
          emergency_contact_phone: string | null
          emergency_contact_relationship: string | null
          first_name: string | null
          first_surname: string | null
          full_name: string
          id: string
          is_deleted: boolean | null
          numero_afiliado: string | null
          obra_social: string | null
          phone: string
          preferred_name: string | null
          reminder_preference: string | null
          second_name: string | null
          second_surname: string | null
          sesiones_autorizadas: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          contact_auth_email?: boolean | null
          contact_auth_email_at?: string | null
          contact_auth_whatsapp?: boolean | null
          copago?: number | null
          created_at?: string | null
          date_of_birth: string
          deleted_at?: string | null
          document_id: string
          email?: string | null
          email_hard_bounce_count?: number
          email_invalid?: boolean
          emergency_contact_name?: string | null
          emergency_contact_phone?: string | null
          emergency_contact_relationship?: string | null
          first_name?: string | null
          first_surname?: string | null
          full_name: string
          id?: string
          is_deleted?: boolean | null
          numero_afiliado?: string | null
          obra_social?: string | null
          phone: string
          preferred_name?: string | null
          reminder_preference?: string | null
          second_name?: string | null
          second_surname?: string | null
          sesiones_autorizadas?: number | null
          updated_at?: string | null
        }
        Update: {
          clinic_id?: string
          contact_auth_email?: boolean | null
          contact_auth_email_at?: string | null
          contact_auth_whatsapp?: boolean | null
          copago?: number | null
          created_at?: string | null
          date_of_birth?: string
          deleted_at?: string | null
          document_id?: string
          email?: string | null
          email_hard_bounce_count?: number
          email_invalid?: boolean
          emergency_contact_name?: string | null
          emergency_contact_phone?: string | null
          emergency_contact_relationship?: string | null
          first_name?: string | null
          first_surname?: string | null
          full_name?: string
          id?: string
          is_deleted?: boolean | null
          numero_afiliado?: string | null
          obra_social?: string | null
          phone?: string
          preferred_name?: string | null
          reminder_preference?: string | null
          second_name?: string | null
          second_surname?: string | null
          sesiones_autorizadas?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "patients_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      practitioner_availability: {
        Row: {
          capacity: number | null
          clinic_id: string
          created_at: string | null
          from_time: string
          id: string
          practitioner_id: string
          slot_minutes: number | null
          to_time: string
          updated_at: string | null
          weekday: number
        }
        ComputedFields: never
        Insert: {
          capacity?: number | null
          clinic_id: string
          created_at?: string | null
          from_time: string
          id?: string
          practitioner_id: string
          slot_minutes?: number | null
          to_time: string
          updated_at?: string | null
          weekday: number
        }
        Update: {
          capacity?: number | null
          clinic_id?: string
          created_at?: string | null
          from_time?: string
          id?: string
          practitioner_id?: string
          slot_minutes?: number | null
          to_time?: string
          updated_at?: string | null
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "practitioner_availability_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practitioner_availability_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id"]
          },
        ]
      }
      practitioner_treatments: {
        Row: {
          clinic_id: string
          created_at: string | null
          id: string
          practitioner_id: string
          treatment_type_id: string
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          created_at?: string | null
          id?: string
          practitioner_id: string
          treatment_type_id: string
        }
        Update: {
          clinic_id?: string
          created_at?: string | null
          id?: string
          practitioner_id?: string
          treatment_type_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "practitioner_treatments_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practitioner_treatments_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practitioner_treatments_treatment_type_id_fkey"
            columns: ["treatment_type_id"]
            isOneToOne: false
            referencedRelation: "treatment_types"
            referencedColumns: ["id"]
          },
        ]
      }
      practitioners: {
        Row: {
          clinic_id: string
          color: string | null
          created_at: string | null
          display_name: string
          email: string | null
          id: string
          is_active: boolean | null
          license_id: string | null
          notes: string | null
          phone: string | null
          prefix: string | null
          specialties: string[] | null
          updated_at: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          color?: string | null
          created_at?: string | null
          display_name: string
          email?: string | null
          id?: string
          is_active?: boolean | null
          license_id?: string | null
          notes?: string | null
          phone?: string | null
          prefix?: string | null
          specialties?: string[] | null
          updated_at?: string | null
          user_id?: string | null
        }
        Update: {
          clinic_id?: string
          color?: string | null
          created_at?: string | null
          display_name?: string
          email?: string | null
          id?: string
          is_active?: boolean | null
          license_id?: string | null
          notes?: string | null
          phone?: string | null
          prefix?: string | null
          specialties?: string[] | null
          updated_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "practitioners_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practitioners_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      roles: {
        Row: {
          description: string | null
          id: string
        }
        ComputedFields: never
        Insert: {
          description?: string | null
          id: string
        }
        Update: {
          description?: string | null
          id?: string
        }
        Relationships: []
      }
      schedule_exceptions: {
        Row: {
          clinic_id: string
          created_at: string | null
          created_by: string | null
          date: string
          from_time: string | null
          id: string
          practitioner_id: string | null
          reason: string | null
          to_time: string | null
          type: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          created_at?: string | null
          created_by?: string | null
          date: string
          from_time?: string | null
          id?: string
          practitioner_id?: string | null
          reason?: string | null
          to_time?: string | null
          type: string
          updated_at?: string | null
        }
        Update: {
          clinic_id?: string
          created_at?: string | null
          created_by?: string | null
          date?: string
          from_time?: string | null
          id?: string
          practitioner_id?: string | null
          reason?: string | null
          to_time?: string | null
          type?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "schedule_exceptions_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "schedule_exceptions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "schedule_exceptions_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id"]
          },
        ]
      }
      suppressed_emails: {
        Row: {
          created_at: string
          email: string
          id: string
          metadata: Json | null
          reason: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          id?: string
          metadata?: Json | null
          reason: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          metadata?: Json | null
          reason?: string
        }
        Relationships: []
      }
      treatment_types: {
        Row: {
          clinic_id: string
          color: string | null
          created_at: string | null
          default_duration_minutes: number
          description: string | null
          id: string
          is_active: boolean | null
          max_concurrent: number
          name: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          color?: string | null
          created_at?: string | null
          default_duration_minutes: number
          description?: string | null
          id?: string
          is_active?: boolean | null
          max_concurrent?: number
          name: string
          updated_at?: string | null
        }
        Update: {
          clinic_id?: string
          color?: string | null
          created_at?: string | null
          default_duration_minutes?: number
          description?: string | null
          id?: string
          is_active?: boolean | null
          max_concurrent?: number
          name?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "treatment_types_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
        ]
      }
      user_preferences: {
        Row: {
          compact_view: boolean
          created_at: string
          dark_theme: boolean
          email_notifications: boolean
          push_notifications: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          compact_view?: boolean
          created_at?: string
          dark_theme?: boolean
          email_notifications?: boolean
          push_notifications?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          compact_view?: boolean
          created_at?: string
          dark_theme?: boolean
          email_notifications?: boolean
          push_notifications?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          active: boolean | null
          clinic_id: string | null
          created_at: string | null
          id: string
          role_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean | null
          clinic_id?: string | null
          created_at?: string | null
          id?: string
          role_id: string
          user_id: string
        }
        Update: {
          active?: boolean | null
          clinic_id?: string | null
          created_at?: string | null
          id?: string
          role_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_roles_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          auth_user_id: string | null
          created_at: string | null
          email: string
          full_name: string
          id: string
          is_active: boolean | null
          locale: string | null
          phone: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          auth_user_id?: string | null
          created_at?: string | null
          email: string
          full_name: string
          id?: string
          is_active?: boolean | null
          locale?: string | null
          phone?: string | null
          updated_at?: string | null
        }
        Update: {
          auth_user_id?: string | null
          created_at?: string | null
          email?: string
          full_name?: string
          id?: string
          is_active?: boolean | null
          locale?: string | null
          phone?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      waitlist_entries: {
        Row: {
          clinic_id: string
          created_at: string
          created_by: string | null
          id: string
          notes: string | null
          patient_id: string
          practitioner_id: string
          preferred_from_time: string | null
          preferred_to_time: string | null
          preferred_weekdays: number[] | null
          queue_order: number
          silence_count: number
          status: string
          treatment_type_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          clinic_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          patient_id: string
          practitioner_id: string
          preferred_from_time?: string | null
          preferred_to_time?: string | null
          preferred_weekdays?: number[] | null
          queue_order?: number
          silence_count?: number
          status?: string
          treatment_type_id?: string | null
          updated_at?: string
        }
        Update: {
          clinic_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          notes?: string | null
          patient_id?: string
          practitioner_id?: string
          preferred_from_time?: string | null
          preferred_to_time?: string | null
          preferred_weekdays?: number[] | null
          queue_order?: number
          silence_count?: number
          status?: string
          treatment_type_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "waitlist_entries_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_patient_id_fkey"
            columns: ["patient_id"]
            isOneToOne: false
            referencedRelation: "patients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_treatment_type_id_fkey"
            columns: ["treatment_type_id"]
            isOneToOne: false
            referencedRelation: "treatment_types"
            referencedColumns: ["id"]
          },
        ]
      }
      waitlist_offers: {
        Row: {
          appointment_id: string | null
          clinic_id: string
          created_at: string
          entry_id: string
          expires_at: string
          id: string
          offered_at: string
          offered_by: string | null
          practitioner_id: string
          resolved_by: string | null
          responded_at: string | null
          slot_date: string
          slot_duration_minutes: number
          slot_start_time: string
          status: string
          treatment_type_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          clinic_id: string
          created_at?: string
          entry_id: string
          expires_at: string
          id?: string
          offered_at?: string
          offered_by?: string | null
          practitioner_id: string
          resolved_by?: string | null
          responded_at?: string | null
          slot_date: string
          slot_duration_minutes: number
          slot_start_time: string
          status?: string
          treatment_type_id?: string | null
          updated_at?: string
        }
        Update: {
          appointment_id?: string | null
          clinic_id?: string
          created_at?: string
          entry_id?: string
          expires_at?: string
          id?: string
          offered_at?: string
          offered_by?: string | null
          practitioner_id?: string
          resolved_by?: string | null
          responded_at?: string | null
          slot_date?: string
          slot_duration_minutes?: number
          slot_start_time?: string
          status?: string
          treatment_type_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "waitlist_offers_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_offers_clinic_id_fkey"
            columns: ["clinic_id"]
            isOneToOne: false
            referencedRelation: "clinics"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_offers_entry_id_fkey"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "waitlist_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_offers_offered_by_fkey"
            columns: ["offered_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_offers_practitioner_id_fkey"
            columns: ["practitioner_id"]
            isOneToOne: false
            referencedRelation: "practitioners"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_offers_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_offers_treatment_type_id_fkey"
            columns: ["treatment_type_id"]
            isOneToOne: false
            referencedRelation: "treatment_types"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      assign_platform_roles_to_clinic: {
        Args: { _clinic_id: string }
        Returns: undefined
      }
      auto_mark_no_show: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      caller_admin_level: { Args: { p_clinic_id: string }; Returns: number }
      can_add_user_role: {
        Args: { p_clinic_id: string; p_role_id: string; p_user_id: string }
        Returns: boolean
      }
      can_manage_appointment: {
        Args: { p_clinic_id: string; p_practitioner_id: string }
        Returns: boolean
      }
      can_view_user: { Args: { target_user_id: string }; Returns: boolean }
      can_write_user_role: {
        Args: { p_clinic_id: string; p_role_id: string; p_user_id: string }
        Returns: boolean
      }
      claim_auto_reminder: {
        Args: { p_appointment_id: string; p_reminder_type?: string }
        Returns: string
      }
      clinic_role_level: { Args: { p_role_id: string }; Returns: number }
      create_clinic_onboarding: {
        Args: {
          p_country_code?: string
          p_default_currency?: string
          p_name: string
          p_timezone?: string
        }
        Returns: string
      }
      current_auth_user_id: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      current_practitioner_id: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      delete_appointments_batch: {
        Args: { p_appointment_ids: string[] }
        Returns: Json
      }
      ensure_public_user: {
        Args: { p_auth_user_id: string; p_email: string; p_full_name: string }
        Returns: Json
      }
      get_appointment_email_audit: {
        Args: {
          p_clinic_id?: string
          p_date_from?: string
          p_date_to?: string
          p_limit?: number
          p_offset?: number
          p_recipient?: string
        }
        Returns: {
          appointment_id: string
          clinic_id: string
          clinic_name: string
          created_at: string
          id: string
          recipient_email: string
          template_name: string
          total_count: number
          user_email: string
          user_full_name: string
          user_id: string
          was_test: boolean
        }[]
      }
      get_first_visit_dates: {
        Args: { p_clinic_id: string; p_patient_ids: string[] }
        Returns: {
          first_date: string
          patient_id: string
        }[]
      }
      get_last_appointment_email_send: {
        Args: { p_appointment_id: string }
        Returns: {
          recipient_email: string
          sent_at: string
          user_full_name: string
        }[]
      }
      get_last_clinic_backup_at: {
        Args: { _clinic_id: string }
        Returns: string
      }
      get_platform_staff_user_ids: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      is_admin_clinic: { Args: { target_clinic_id: string }; Returns: boolean }
      is_health_pro: { Args: { target_clinic_id: string }; Returns: boolean }
      is_receptionist: { Args: { target_clinic_id: string }; Returns: boolean }
      is_super_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_tenant_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      log_appointment_email_sent: {
        Args: {
          p_appointment_id: string
          p_recipient_email: string
          p_template_name: string
          p_was_test?: boolean
        }
        Returns: string
      }
      mark_patient_email_bounced: { Args: { p_email: string }; Returns: number }
      practitioner_has_schedule_on: {
        Args: { p_clinic_id: string; p_date: string; p_practitioner_id: string }
        Returns: boolean
      }
      resolve_availability_version_id: {
        Args: { p_clinic_id: string; p_date: string; p_practitioner_id: string }
        Returns: string
      }
      resolved_practitioner_availability: {
        Args: { p_clinic_id: string; p_date: string; p_practitioner_id: string }
        Returns: {
          capacity: number
          from_time: string
          slot_minutes: number
          to_time: string
          weekday: number
        }[]
      }
      super_admin_create_clinic: {
        Args: {
          p_country_code?: string
          p_default_currency?: string
          p_name: string
          p_owner_user_id?: string
          p_timezone?: string
        }
        Returns: string
      }
      validate_and_create_appointment: {
        Args: {
          p_clinic_id: string
          p_date: string
          p_duration_minutes?: number
          p_mode?: string
          p_notes?: string
          p_patient_id: string
          p_practitioner_id: string
          p_start_time: string
          p_sub_slot?: number
          p_treatment_type_key?: string
        }
        Returns: Json
      }
      validate_and_create_appointments_batch: {
        Args: { p_appointments: Json }
        Returns: Json
      }
      validate_and_update_appointment: {
        Args: {
          p_appointment_id: string
          p_date?: string
          p_notes?: string
          p_practitioner_id?: string
          p_start_time?: string
          p_status?: string
          p_sub_slot?: number
          p_treatment_type_key?: string
        }
        Returns: Json
      }
      verify_backup_token: { Args: { p_token: string }; Returns: boolean }
      waitlist_confirm_offer: { Args: { p_offer_id: string }; Returns: Json }
      waitlist_create_offer: {
        Args: {
          p_entry_id: string
          p_slot_date: string
          p_slot_duration_minutes: number
          p_slot_start_time: string
          p_treatment_type_id?: string
        }
        Returns: Json
      }
      waitlist_entry_patients: {
        Args: { p_clinic_id: string; p_practitioner_id: string }
        Returns: {
          contact_auth_email: boolean
          email: string
          entry_id: string
          first_name: string
          first_surname: string
          full_name: string
          second_name: string
          second_surname: string
        }[]
      }
      waitlist_expire_offers: {
        Args: { p_clinic_id: string; p_practitioner_id?: string }
        Returns: number
      }
      waitlist_resolve_offer: {
        Args: { p_action: string; p_offer_id: string }
        Returns: Json
      }
    }
    Enums: {
      appointment_mode: "in_person" | "virtual" | "home_visit"
      appointment_status:
        | "scheduled"
        | "confirmed"
        | "completed"
        | "cancelled"
        | "no_show"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      appointment_mode: ["in_person", "virtual", "home_visit"],
      appointment_status: [
        "scheduled",
        "confirmed",
        "completed",
        "cancelled",
        "no_show",
      ],
    },
  },
} as const
