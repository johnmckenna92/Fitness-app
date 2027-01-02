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
    PostgrestVersion: "14.18"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      ai_roster_summaries: {
        Row: {
          action_items: Json | null
          ai_summary_text: string
          generated_at: string | null
          id: string
          metrics_overview: Json
          summary_period_end: string
          summary_period_start: string
          trainer_id: string
        }
        Insert: {
          action_items?: Json | null
          ai_summary_text: string
          generated_at?: string | null
          id?: string
          metrics_overview?: Json
          summary_period_end: string
          summary_period_start: string
          trainer_id: string
        }
        Update: {
          action_items?: Json | null
          ai_summary_text?: string
          generated_at?: string | null
          id?: string
          metrics_overview?: Json
          summary_period_end?: string
          summary_period_start?: string
          trainer_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_roster_summaries_trainer_id_fkey"
            columns: ["trainer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_messages: {
        Row: {
          content: string
          created_at: string | null
          id: string
          role: string
          session_id: string
          user_id: string
        }
        Insert: {
          content: string
          created_at?: string | null
          id?: string
          role: string
          session_id: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string | null
          id?: string
          role?: string
          session_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "chat_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_messages_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_sessions: {
        Row: {
          created_at: string | null
          id: string
          title: string
          updated_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          title?: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          title?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      client_achievements: {
        Row: {
          achievement_type: string
          description: string | null
          earned_at: string | null
          id: string
          metadata: Json | null
          server_verified: boolean
          title: string
          user_id: string
        }
        Insert: {
          achievement_type: string
          description?: string | null
          earned_at?: string | null
          id?: string
          metadata?: Json | null
          server_verified?: boolean
          title: string
          user_id: string
        }
        Update: {
          achievement_type?: string
          description?: string | null
          earned_at?: string | null
          id?: string
          metadata?: Json | null
          server_verified?: boolean
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_achievements_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      client_health_metrics: {
        Row: {
          date: string
          id: string
          steps_rag: string
          synced_at: string | null
          user_id: string
        }
        Insert: {
          date?: string
          id?: string
          steps_rag: string
          synced_at?: string | null
          user_id: string
        }
        Update: {
          date?: string
          id?: string
          steps_rag?: string
          synced_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_health_metrics_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_logs: {
        Row: {
          barcode: string | null
          calories: number
          carbs: number
          client_mutation_id: string | null
          fats: number
          food_name: string
          id: string
          logged_at: string
          meal_type: string
          protein: number
          serving_size: number
          user_id: string
        }
        Insert: {
          barcode?: string | null
          calories: number
          carbs: number
          client_mutation_id?: string | null
          fats: number
          food_name: string
          id?: string
          logged_at?: string
          meal_type: string
          protein: number
          serving_size: number
          user_id: string
        }
        Update: {
          barcode?: string | null
          calories?: number
          carbs?: number
          client_mutation_id?: string | null
          fats?: number
          food_name?: string
          id?: string
          logged_at?: string
          meal_type?: string
          protein?: number
          serving_size?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ideas_hub: {
        Row: {
          ai_similarity_score: number | null
          category: string
          created_at: string | null
          dedup_group_id: string | null
          description: string
          id: string
          status: string
          title: string
          updated_at: string | null
          upvotes_count: number
          user_id: string
        }
        Insert: {
          ai_similarity_score?: number | null
          category?: string
          created_at?: string | null
          dedup_group_id?: string | null
          description: string
          id?: string
          status?: string
          title: string
          updated_at?: string | null
          upvotes_count?: number
          user_id: string
        }
        Update: {
          ai_similarity_score?: number | null
          category?: string
          created_at?: string | null
          dedup_group_id?: string | null
          description?: string
          id?: string
          status?: string
          title?: string
          updated_at?: string | null
          upvotes_count?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ideas_hub_dedup_group_id_fkey"
            columns: ["dedup_group_id"]
            isOneToOne: false
            referencedRelation: "ideas_hub"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ideas_hub_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ideas_hub_votes: {
        Row: {
          created_at: string | null
          idea_id: string
          user_id: string
        }
        Insert: {
          created_at?: string | null
          idea_id: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          idea_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ideas_hub_votes_idea_id_fkey"
            columns: ["idea_id"]
            isOneToOne: false
            referencedRelation: "ideas_hub"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ideas_hub_votes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          action_payload: Json | null
          created_at: string
          id: string
          is_read: boolean
          message: string
          title: string
          type: string
          user_id: string
        }
        Insert: {
          action_payload?: Json | null
          created_at?: string
          id?: string
          is_read?: boolean
          message: string
          title: string
          type: string
          user_id: string
        }
        Update: {
          action_payload?: Json | null
          created_at?: string
          id?: string
          is_read?: boolean
          message?: string
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      push_tokens: {
        Row: {
          platform: string | null
          token: string
          updated_at: string
          user_id: string
        }
        Insert: {
          platform?: string | null
          token: string
          updated_at?: string
          user_id: string
        }
        Update: {
          platform?: string | null
          token?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      weekly_reports: {
        Row: {
          adherence_pct: number
          avg_calories: number
          avg_protein: number
          avg_steps: number
          created_at: string
          daily_series: Json
          days_logged: number
          id: string
          updated_at: string
          user_id: string
          week_start_date: string
          weight_delta_kg: number | null
          weight_end_kg: number | null
          weight_start_kg: number | null
        }
        Insert: {
          adherence_pct?: number
          avg_calories?: number
          avg_protein?: number
          avg_steps?: number
          created_at?: string
          daily_series?: Json
          days_logged?: number
          id?: string
          updated_at?: string
          user_id: string
          week_start_date: string
          weight_delta_kg?: number | null
          weight_end_kg?: number | null
          weight_start_kg?: number | null
        }
        Update: {
          adherence_pct?: number
          avg_calories?: number
          avg_protein?: number
          avg_steps?: number
          created_at?: string
          daily_series?: Json
          days_logged?: number
          id?: string
          updated_at?: string
          user_id?: string
          week_start_date?: string
          weight_delta_kg?: number | null
          weight_end_kg?: number | null
          weight_start_kg?: number | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          account_number: string | null
          account_status: string
          activity_level: string | null
          age: number | null
          avatar_url: string | null
          certification_links: Json | null
          client_state: string
          credentials: string[] | null
          custom_home_layout: Json | null
          daily_image_extractions_used: number | null
          daily_url_extractions_used: number | null
          deleted_at: string | null
          dietary_preferences: string[] | null
          dynamic_activity_enabled: boolean
          expo_push_token: string | null
          full_name: string | null
          goals: string[] | null
          hard_exclusions: string[] | null
          height: number | null
          id: string
          is_pro: boolean | null
          last_extraction_date: string | null
          macro_variance: number | null
          meals_per_day: number | null
          protocol_notes: string | null
          pt_notes: string | null
          role: string
          self_managed_macros: boolean | null
          flex_reserve_enabled: boolean
          flex_reserve_daily_kcal: number
          flex_reserve_day: string
          allow_flex_reserve: boolean
          sex: string | null
          step_goal: number
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          subscription_status: string | null
          subscription_tier: string | null
          target_calories: number | null
          target_carbs: number | null
          target_fats: number | null
          target_protein: number | null
          trainer_bio: string | null
          coaching_title: string | null
          cimspa_directory_url: string | null
          trainer_id: string | null
          training_day_mode: string
          training_days: number[]
          updated_at: string | null
          use_custom_layout: boolean | null
          weight: number | null
        }
        Insert: {
          account_number?: string | null
          account_status?: string
          activity_level?: string | null
          age?: number | null
          avatar_url?: string | null
          certification_links?: Json | null
          client_state?: string
          credentials?: string[] | null
          custom_home_layout?: Json | null
          daily_image_extractions_used?: number | null
          daily_url_extractions_used?: number | null
          deleted_at?: string | null
          dynamic_activity_enabled?: boolean
          expo_push_token?: string | null
          full_name?: string | null
          goals?: string[] | null
          height?: number | null
          id: string
          is_pro?: boolean | null
          last_extraction_date?: string | null
          macro_variance?: number | null
          meals_per_day?: number | null
          protocol_notes?: string | null
          pt_notes?: string | null
          role?: string
          self_managed_macros?: boolean | null
          flex_reserve_enabled?: boolean
          flex_reserve_daily_kcal?: number
          flex_reserve_day?: string
          allow_flex_reserve?: boolean
          sex?: string | null
          step_goal?: number
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          subscription_status?: string | null
          subscription_tier?: string | null
          target_calories?: number | null
          target_carbs?: number | null
          target_fats?: number | null
          target_protein?: number | null
          trainer_bio?: string | null
          coaching_title?: string | null
          cimspa_directory_url?: string | null
          trainer_id?: string | null
          training_day_mode?: string
          training_days?: number[]
          updated_at?: string | null
          use_custom_layout?: boolean | null
          weight?: number | null
        }
        Update: {
          account_number?: string | null
          account_status?: string
          activity_level?: string | null
          age?: number | null
          avatar_url?: string | null
          certification_links?: Json | null
          client_state?: string
          credentials?: string[] | null
          custom_home_layout?: Json | null
          daily_image_extractions_used?: number | null
          daily_url_extractions_used?: number | null
          deleted_at?: string | null
          dietary_preferences?: string[] | null
          dynamic_activity_enabled?: boolean
          expo_push_token?: string | null
          full_name?: string | null
          goals?: string[] | null
          hard_exclusions?: string[] | null
          height?: number | null
          id?: string
          is_pro?: boolean | null
          last_extraction_date?: string | null
          macro_variance?: number | null
          meals_per_day?: number | null
          protocol_notes?: string | null
          pt_notes?: string | null
          role?: string
          self_managed_macros?: boolean | null
          flex_reserve_enabled?: boolean
          flex_reserve_daily_kcal?: number
          flex_reserve_day?: string
          allow_flex_reserve?: boolean
          sex?: string | null
          step_goal?: number
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          subscription_status?: string | null
          subscription_tier?: string | null
          target_calories?: number | null
          target_carbs?: number | null
          target_fats?: number | null
          target_protein?: number | null
          trainer_bio?: string | null
          coaching_title?: string | null
          cimspa_directory_url?: string | null
          trainer_id?: string | null
          training_day_mode?: string
          training_days?: number[]
          updated_at?: string | null
          use_custom_layout?: boolean | null
          weight?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_trainer_id_fkey"
            columns: ["trainer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limits: {
        Row: {
          created_at: string | null
          endpoint: string
          id: string
          user_id: string
        }
        Insert: {
          created_at?: string | null
          endpoint: string
          id?: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          endpoint?: string
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      recipes: {
        Row: {
          allergens: string[]
          calories: number | null
          carbs: number | null
          cholesterol: number | null
          cook_time: string | null
          description: string | null
          fats: number | null
          fatsecret_recipe_id: string | null
          fiber: number | null
          has_valid_image: boolean | null
          id: number
          image_type: string | null
          image_url: string | null
          images: Json | null
          ingredient_quantities: Json | null
          ingredients: Json | null
          instructions: Json | null
          is_community: boolean
          meal_types: string[]
          moderation_status: string
          prep_time: string | null
          protein: number | null
          saturated_fats: number | null
          servings: number | null
          slug: string | null
          sodium: number | null
          source: string
          sugar: number | null
          tags: string[]
          title: string
          total_time: string | null
          updated_at: string
          user_id: string | null
          visibility: string | null
        }
        Insert: {
          allergens?: string[]
          calories?: number | null
          carbs?: number | null
          cholesterol?: number | null
          cook_time?: string | null
          description?: string | null
          fats?: number | null
          fatsecret_recipe_id?: string | null
          fiber?: number | null
          has_valid_image?: boolean | null
          id?: number
          image_type?: string | null
          image_url?: string | null
          images?: Json | null
          ingredient_quantities?: Json | null
          ingredients?: Json | null
          instructions?: Json | null
          is_community?: boolean
          meal_types?: string[]
          moderation_status?: string
          prep_time?: string | null
          protein?: number | null
          saturated_fats?: number | null
          servings?: number | null
          slug?: string | null
          sodium?: number | null
          source?: string
          sugar?: number | null
          tags?: string[]
          title: string
          total_time?: string | null
          updated_at?: string
          user_id?: string | null
          visibility?: string | null
        }
        Update: {
          allergens?: string[]
          calories?: number | null
          carbs?: number | null
          cholesterol?: number | null
          cook_time?: string | null
          description?: string | null
          fats?: number | null
          fatsecret_recipe_id?: string | null
          fiber?: number | null
          has_valid_image?: boolean | null
          id?: number
          image_type?: string | null
          image_url?: string | null
          images?: Json | null
          ingredient_quantities?: Json | null
          ingredients?: Json | null
          instructions?: Json | null
          is_community?: boolean
          meal_types?: string[]
          moderation_status?: string
          prep_time?: string | null
          protein?: number | null
          saturated_fats?: number | null
          servings?: number | null
          slug?: string | null
          sodium?: number | null
          source?: string
          sugar?: number | null
          tags?: string[]
          title?: string
          total_time?: string | null
          updated_at?: string
          user_id?: string | null
          visibility?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "recipes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      shopping_list_history: {
        Row: {
          adherence_rate: number | null
          checked_items: number | null
          created_at: string | null
          id: string
          raw_ingredients: string[] | null
          sections: Json | null
          title: string
          total_items: number | null
          user_id: string
        }
        Insert: {
          adherence_rate?: number | null
          checked_items?: number | null
          created_at?: string | null
          id?: string
          raw_ingredients?: string[] | null
          sections?: Json | null
          title: string
          total_items?: number | null
          user_id: string
        }
        Update: {
          adherence_rate?: number | null
          checked_items?: number | null
          created_at?: string | null
          id?: string
          raw_ingredients?: string[] | null
          sections?: Json | null
          title?: string
          total_items?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shopping_list_history_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      shopping_lists: {
        Row: {
          adherence_rate: number | null
          checked_items: number | null
          created_at: string | null
          id: string
          raw_ingredients: string[] | null
          sections: Json | null
          total_items: number | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          adherence_rate?: number | null
          checked_items?: number | null
          created_at?: string | null
          id?: string
          raw_ingredients?: string[] | null
          sections?: Json | null
          total_items?: number | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          adherence_rate?: number | null
          checked_items?: number | null
          created_at?: string | null
          id?: string
          raw_ingredients?: string[] | null
          sections?: Json | null
          total_items?: number | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shopping_lists_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      support_tickets: {
        Row: {
          ai_reply: string | null
          created_at: string | null
          id: string
          message: string
          status: string
          subject: string
          updated_at: string | null
          user_id: string
        }
        Insert: {
          ai_reply?: string | null
          created_at?: string | null
          id?: string
          message: string
          status?: string
          subject: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          ai_reply?: string | null
          created_at?: string | null
          id?: string
          message?: string
          status?: string
          subject?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_tickets_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      trainer_invites: {
        Row: {
          created_at: string | null
          expires_at: string
          id: string
          invite_code: string
          status: string
          trainer_id: string
          used_at: string | null
          used_by_id: string | null
        }
        Insert: {
          created_at?: string | null
          expires_at: string
          id?: string
          invite_code: string
          status?: string
          trainer_id: string
          used_at?: string | null
          used_by_id?: string | null
        }
        Update: {
          created_at?: string | null
          expires_at?: string
          id?: string
          invite_code?: string
          status?: string
          trainer_id?: string
          used_at?: string | null
          used_by_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trainer_invites_trainer_id_fkey"
            columns: ["trainer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trainer_invites_used_by_id_fkey"
            columns: ["used_by_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      trainer_licenses: {
        Row: {
          add_ons: Json
          billing_cycle: string | null
          created_at: string | null
          expires_at: string | null
          id: string
          is_active: boolean
          max_clients: number
          tier: string
          trainer_id: string
          updated_at: string | null
        }
        Insert: {
          add_ons?: Json
          billing_cycle?: string | null
          created_at?: string | null
          expires_at?: string | null
          id?: string
          is_active?: boolean
          max_clients?: number
          tier?: string
          trainer_id: string
          updated_at?: string | null
        }
        Update: {
          add_ons?: Json
          billing_cycle?: string | null
          created_at?: string | null
          expires_at?: string | null
          id?: string
          is_active?: boolean
          max_clients?: number
          tier?: string
          trainer_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trainer_licenses_trainer_id_fkey"
            columns: ["trainer_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      trainer_ui_configs: {
        Row: {
          home_layout: Json
          id: string
          trainer_id: string
          updated_at: string | null
        }
        Insert: {
          home_layout?: Json
          id?: string
          trainer_id: string
          updated_at?: string | null
        }
        Update: {
          home_layout?: Json
          id?: string
          trainer_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trainer_ui_configs_trainer_id_fkey"
            columns: ["trainer_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_preferences: {
        Row: {
          disliked_ingredients: string[] | null
          disliked_recipe_ids: number[] | null
          disliked_tags: string[] | null
          last_swipe_timestamp: string | null
          liked_ingredients: string[] | null
          liked_recipe_ids: number[] | null
          liked_tags: string[] | null
          look_alike_dictionary: Json | null
          preferred_tags: Json | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          disliked_ingredients?: string[] | null
          disliked_recipe_ids?: number[] | null
          disliked_tags?: string[] | null
          last_swipe_timestamp?: string | null
          liked_ingredients?: string[] | null
          liked_recipe_ids?: number[] | null
          liked_tags?: string[] | null
          look_alike_dictionary?: Json | null
          preferred_tags?: Json | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          disliked_ingredients?: string[] | null
          disliked_recipe_ids?: number[] | null
          disliked_tags?: string[] | null
          last_swipe_timestamp?: string | null
          liked_ingredients?: string[] | null
          liked_recipe_ids?: number[] | null
          liked_tags?: string[] | null
          look_alike_dictionary?: Json | null
          preferred_tags?: Json | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      consume_trainer_invite: {
        Args: { p_invite_code: string; p_user_id: string }
        Returns: Json
      }
      get_my_trainer_id: { Args: never; Returns: string }
      get_my_effective_coach_suites: {
        Args: Record<string, never>
        Returns: string[]
      }
      increment_rate_limit: {
        Args: {
          p_endpoint: string
          p_limit: number
          p_user_id: string
          p_window_seconds: number
        }
        Returns: boolean
      }
      mark_notification_as_read: {
        Args: { p_notification_id: string }
        Returns: boolean
      }
      record_swipe: {
        Args: { p_recipe_id: number; p_action: string }
        Returns: Json
      }
      get_recipe_recommendations: {
        Args: { p_limit?: number }
        Returns: {
          allergens: string[]
          calories: number | null
          carbs: number | null
          cholesterol: number | null
          cook_time: string | null
          description: string | null
          fats: number | null
          fiber: number | null
          has_valid_image: boolean | null
          id: number
          image_url: string | null
          images: Json | null
          ingredient_quantities: Json | null
          ingredients: Json | null
          instructions: Json | null
          match_score: number
          meal_types: string[]
          prep_time: string | null
          protein: number | null
          saturated_fats: number | null
          servings: number | null
          slug: string | null
          sodium: number | null
          source: string
          sugar: number | null
          tags: string[]
          title: string
          total_time: string | null
        }[]
      }
      match_recipes_vector: {
        Args: { p_user_id?: string; p_limit?: number; p_threshold?: number }
        Returns: {
          allergens: string[]
          calories: number | null
          carbs: number | null
          cholesterol: number | null
          cook_time: string | null
          description: string | null
          fats: number | null
          fiber: number | null
          has_valid_image: boolean | null
          id: number
          image_url: string | null
          images: Json | null
          ingredient_quantities: Json | null
          ingredients: Json | null
          instructions: Json | null
          meal_types: string[]
          prep_time: string | null
          protein: number | null
          saturated_fats: number | null
          servings: number | null
          similarity: number
          slug: string | null
          sodium: number | null
          source: string
          sugar: number | null
          tags: string[]
          title: string
          total_time: string | null
        }[]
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
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const
