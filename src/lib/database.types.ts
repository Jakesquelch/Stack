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
      buy_ins: {
        Row: {
          amount_pence: number
          created_at: string
          game_id: string
          id: string
          player_id: string
          recorded_by: string | null
        }
        ComputedFields: never
        Insert: {
          amount_pence: number
          created_at?: string
          game_id: string
          id?: string
          player_id: string
          recorded_by?: string | null
        }
        Update: {
          amount_pence?: number
          created_at?: string
          game_id?: string
          id?: string
          player_id?: string
          recorded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "buy_ins_game_id_player_id_fkey"
            columns: ["game_id", "player_id"]
            isOneToOne: false
            referencedRelation: "game_players"
            referencedColumns: ["game_id", "player_id"]
          },
          {
            foreignKeyName: "buy_ins_recorded_by_fkey"
            columns: ["recorded_by"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "buy_ins_recorded_by_fkey"
            columns: ["recorded_by"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      game_players: {
        Row: {
          final_stack_pence: number | null
          game_id: string
          player_id: string
        }
        ComputedFields: never
        Insert: {
          final_stack_pence?: number | null
          game_id: string
          player_id: string
        }
        Update: {
          final_stack_pence?: number | null
          game_id?: string
          player_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "game_players_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "game_players_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "game_players_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      games: {
        Row: {
          default_buy_in_pence: number
          finished_at: string | null
          id: string
          kind: string
          started_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          default_buy_in_pence: number
          finished_at?: string | null
          id?: string
          kind?: string
          started_at?: string
          status?: string
        }
        Update: {
          default_buy_in_pence?: number
          finished_at?: string | null
          id?: string
          kind?: string
          started_at?: string
          status?: string
        }
        Relationships: []
      }
      members: {
        Row: {
          is_admin: boolean
          joined_at: string
          player_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          is_admin?: boolean
          joined_at?: string
          player_id?: string | null
          user_id: string
        }
        Update: {
          is_admin?: boolean
          joined_at?: string
          player_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "members_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "members_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      online_actions: {
        Row: {
          action: string
          amount: number
          created_at: string
          hand_id: string
          player_id: string
          seq: number
          street: string
        }
        ComputedFields: never
        Insert: {
          action: string
          amount: number
          created_at?: string
          hand_id: string
          player_id: string
          seq: number
          street: string
        }
        Update: {
          action?: string
          amount?: number
          created_at?: string
          hand_id?: string
          player_id?: string
          seq?: number
          street?: string
        }
        Relationships: [
          {
            foreignKeyName: "online_actions_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: false
            referencedRelation: "online_hands"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "online_actions_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "online_actions_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      online_chat: {
        Row: {
          body: string
          created_at: string
          id: number
          player_id: string
          table_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          id?: never
          player_id: string
          table_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: never
          player_id?: string
          table_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "online_chat_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "online_chat_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "online_chat_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "online_tables"
            referencedColumns: ["id"]
          },
        ]
      }
      online_hand_secrets: {
        Row: {
          hand: NonNullable<Json>
          hand_id: string
        }
        ComputedFields: never
        Insert: {
          hand: NonNullable<Json>
          hand_id: string
        }
        Update: {
          hand?: NonNullable<Json>
          hand_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "online_hand_secrets_hand_id_fkey"
            columns: ["hand_id"]
            isOneToOne: true
            referencedRelation: "online_hands"
            referencedColumns: ["id"]
          },
        ]
      }
      online_hands: {
        Row: {
          action_deadline: string | null
          created_at: string
          finished: boolean
          hand_no: number
          id: string
          state: NonNullable<Json>
          table_id: string
        }
        ComputedFields: never
        Insert: {
          action_deadline?: string | null
          created_at?: string
          finished?: boolean
          hand_no: number
          id: string
          state: NonNullable<Json>
          table_id: string
        }
        Update: {
          action_deadline?: string | null
          created_at?: string
          finished?: boolean
          hand_no?: number
          id?: string
          state?: NonNullable<Json>
          table_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "online_hands_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "online_tables"
            referencedColumns: ["id"]
          },
        ]
      }
      online_presence: {
        Row: {
          last_seen: string
          player_id: string
          table_id: string
        }
        ComputedFields: never
        Insert: {
          last_seen?: string
          player_id: string
          table_id: string
        }
        Update: {
          last_seen?: string
          player_id?: string
          table_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "online_presence_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "online_presence_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "online_presence_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "online_tables"
            referencedColumns: ["id"]
          },
        ]
      }
      online_seats: {
        Row: {
          auto_show: boolean
          bought_in: number
          cashed_out: number
          hands_dealt: number
          hands_played: number
          leave_after_hand: boolean
          leaving: boolean
          owes_big_blind: boolean
          pending_top_up: number
          player_id: string
          seat_order: number
          sit_out_next_hand: boolean
          stack: number
          status: string
          table_id: string
          time_bank_ms: number
          timeouts: number
        }
        ComputedFields: never
        Insert: {
          auto_show?: boolean
          bought_in?: number
          cashed_out?: number
          hands_dealt?: number
          hands_played?: number
          leave_after_hand?: boolean
          leaving?: boolean
          owes_big_blind?: boolean
          pending_top_up?: number
          player_id: string
          seat_order: number
          sit_out_next_hand?: boolean
          stack: number
          status?: string
          table_id: string
          time_bank_ms: number
          timeouts?: number
        }
        Update: {
          auto_show?: boolean
          bought_in?: number
          cashed_out?: number
          hands_dealt?: number
          hands_played?: number
          leave_after_hand?: boolean
          leaving?: boolean
          owes_big_blind?: boolean
          pending_top_up?: number
          player_id?: string
          seat_order?: number
          sit_out_next_hand?: boolean
          stack?: number
          status?: string
          table_id?: string
          time_bank_ms?: number
          timeouts?: number
        }
        Relationships: [
          {
            foreignKeyName: "online_seats_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "online_seats_player_id_fkey"
            columns: ["player_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "online_seats_table_id_fkey"
            columns: ["table_id"]
            isOneToOne: false
            referencedRelation: "online_tables"
            referencedColumns: ["id"]
          },
        ]
      }
      online_tables: {
        Row: {
          big_blind: number
          button_player: string | null
          closing: boolean
          created_at: string
          disconnect_grace_seconds: number
          finished_at: string | null
          game_id: string | null
          hand_count: number
          host_player: string
          id: string
          max_buy_in: number
          min_buy_in: number
          mode: string
          next_hand_at: string | null
          nit_game: boolean
          nit_round: Json | null
          nit_stake: number
          seven_two_game: boolean
          seven_two_stake: number
          small_blind: number
          status: string
          time_bank_seconds: number
          turn_seconds: number
          version: number
        }
        ComputedFields: never
        Insert: {
          big_blind: number
          button_player?: string | null
          closing?: boolean
          created_at?: string
          disconnect_grace_seconds?: number
          finished_at?: string | null
          game_id?: string | null
          hand_count?: number
          host_player: string
          id?: string
          max_buy_in: number
          min_buy_in: number
          mode: string
          next_hand_at?: string | null
          nit_game?: boolean
          nit_round?: Json | null
          nit_stake?: number
          seven_two_game?: boolean
          seven_two_stake?: number
          small_blind: number
          status?: string
          time_bank_seconds?: number
          turn_seconds?: number
          version?: number
        }
        Update: {
          big_blind?: number
          button_player?: string | null
          closing?: boolean
          created_at?: string
          disconnect_grace_seconds?: number
          finished_at?: string | null
          game_id?: string | null
          hand_count?: number
          host_player?: string
          id?: string
          max_buy_in?: number
          min_buy_in?: number
          mode?: string
          next_hand_at?: string | null
          nit_game?: boolean
          nit_round?: Json | null
          nit_stake?: number
          seven_two_game?: boolean
          seven_two_stake?: number
          small_blind?: number
          status?: string
          time_bank_seconds?: number
          turn_seconds?: number
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "online_tables_button_player_fkey"
            columns: ["button_player"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "online_tables_button_player_fkey"
            columns: ["button_player"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "online_tables_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "online_tables_host_player_fkey"
            columns: ["host_player"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "online_tables_host_player_fkey"
            columns: ["host_player"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
      players: {
        Row: {
          created_at: string
          id: string
          is_regular: boolean
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_regular?: boolean
          name: string
        }
        Update: {
          created_at?: string
          id?: string
          is_regular?: boolean
          name?: string
        }
        Relationships: []
      }
      settings: {
        Row: {
          id: number
          passphrase_hash: string
        }
        ComputedFields: never
        Insert: {
          id?: number
          passphrase_hash: string
        }
        Update: {
          id?: number
          passphrase_hash?: string
        }
        Relationships: []
      }
      settlements: {
        Row: {
          amount_pence: number
          from_player: string
          game_id: string
          id: string
          to_player: string
        }
        ComputedFields: never
        Insert: {
          amount_pence: number
          from_player: string
          game_id: string
          id?: string
          to_player: string
        }
        Update: {
          amount_pence?: number
          from_player?: string
          game_id?: string
          id?: string
          to_player?: string
        }
        Relationships: [
          {
            foreignKeyName: "settlements_from_player_fkey"
            columns: ["from_player"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_from_player_fkey"
            columns: ["from_player"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_game_id_fkey"
            columns: ["game_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_to_player_fkey"
            columns: ["to_player"]
            isOneToOne: false
            referencedRelation: "leaderboard"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_to_player_fkey"
            columns: ["to_player"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      leaderboard: {
        Row: {
          buy_ins: number | null
          games: number | null
          id: string | null
          is_regular: boolean | null
          name: string | null
          net_pence: number | null
          rebuys: number | null
          total_in_pence: number | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      add_to_game: {
        Args: { game_id: string; player_id: string }
        Returns: undefined
      }
      finish_game: {
        Args: { game_id: string; transfers: Json }
        Returns: undefined
      }
      join_crew: { Args: { passphrase: string }; Returns: boolean }
      my_hole_cards: { Args: { hand_id: string }; Returns: string[] }
      ping: { Args: Record<PropertyKey, never>; Returns: boolean }
      poker_create: {
        Args: { p_default_buy_in: number; p_table: Json }
        Returns: undefined
      }
      poker_heartbeat: { Args: { table_id: string }; Returns: string }
      poker_load: { Args: { p_table_id: string }; Returns: Json }
      poker_save: {
        Args: {
          p_actions: Json
          p_hands: Json
          p_money?: Json
          p_seats: Json
          p_table: Json
          p_touch: string
          p_version: number
        }
        Returns: number
      }
      remove_game: { Args: { game_id: string }; Returns: undefined }
      send_chat: {
        Args: { body: string; table_id: string }
        Returns: undefined
      }
      set_regular: {
        Args: { player_id: string; regular: boolean }
        Returns: undefined
      }
      start_game: {
        Args: { default_buy_in_pence: number; player_ids: string[] }
        Returns: string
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
