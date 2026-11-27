import { createClient } from "@supabase/supabase-js";

const supabaseUrl = "https://ibtrkujmsxjeiguuulyt.supabase.co";

const supabaseKey = "sb_publishable_jjT50h_l6NDSorwUkGlgHg_zDq8GSjm";

export const supabase = createClient(supabaseUrl, supabaseKey);