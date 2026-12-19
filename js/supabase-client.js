// js/supabase-client.js — Suyuga Accounting
// PENTING: isi dengan URL + publishable/anon key proyek Supabase SUYUGA
// (jangan pernah memakai kredensial proyek Sanno, dan JANGAN memakai
// service_role key di frontend). Kredensial disimpan di suyuga.txt (tidak
// di-commit, tidak ditampilkan).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = 'https://vwxvbaoiqvnthpiwjdij.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_vykRdKWSnRH74BoH5EchKw_Jia45D_q';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
window.supabase = supabase;