"""
Comando para configurar o superusuário admin com senha padrão
"""

from django.core.management.base import BaseCommand
from django.contrib.auth import get_user_model

User = get_user_model()


class Command(BaseCommand):
    help = 'Cria ou atualiza o superusuário admin com senha padrão'

    def handle(self, *args, **options):
        username = 'admin'
        email = 'admin@reachcli.com'
        password = 'admin'
        
        try:
            user = User.objects.get(username=username)
            user.set_password(password)
            user.is_superuser = True
            user.is_staff = True
            user.save()
            self.stdout.write(
                self.style.SUCCESS(f'Superusuario "{username}" atualizado com sucesso!')
            )
        except User.DoesNotExist:
            User.objects.create_superuser(username=username, email=email, password=password)
            self.stdout.write(
                self.style.SUCCESS(f'Superusuario "{username}" criado com sucesso!')
            )
            self.stdout.write(
                self.style.WARNING(f'  Usuario: {username}')
            )
            self.stdout.write(
                self.style.WARNING(f'  Senha: {password}')
            )
