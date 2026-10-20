import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsStrongPassword } from 'class-validator';
import { Transform } from 'class-transformer';

export class RegisterDto {
  @ApiProperty({ example: 'member@example.com' })
  // normalize the email input
  @Transform(({ value }) => (
    typeof value === 'string' ? value.trim().toLowerCase() : value
  ))
  @IsEmail()
  readonly email: string;

  @ApiProperty({ format: 'password' })
  @IsNotEmpty()
  @IsStrongPassword()
  readonly password: string;
}
