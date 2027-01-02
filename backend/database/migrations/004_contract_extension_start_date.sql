-- Lưu ngày bắt đầu kỳ gia hạn hợp đồng. Bản ghi cũ để NULL.
ALTER TABLE contract_extensions
  ADD COLUMN new_start_date DATE NULL AFTER old_end_date;
